"""Service privé sur socket Unix. Une requête et une conversion à la fois."""

import json
import os
import resource
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import io
import re
import zipfile
import zlib
from pathlib import Path
from xml.etree import ElementTree

from validation import (CORRUPT, LIMITS, OOXML, PACKAGE_TYPES, PAGES, PRESENTATION_MEDIA, STRUCTURE, InvalidDocument,
                        read_xml, require, validate_document)

SOCKET = "/run/document-worker/convert.sock"
HEADER = struct.Struct(">4sB4sI")
REPLY = struct.Struct(">4sBI")
MAGIC = b"PD01"
# Taille maximale reçue : 50 Mio pour une présentation (PPTX, ODP), 20 Mio pour les autres documents.
# Une extension falsifiée n'en profite pas : la structure de présentation est exigée ensuite.
MAX_BYTES = 50 * 1024 * 1024
MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
PRESENTATIONS = ('pptx', 'odp')
# L'aperçu PDF reste borné à 20 Mio quel que soit le format d'origine.
MAX_PREVIEW_BYTES = 20 * 1024 * 1024
MAX_PAGES = 200
FILTERS = {
    'docx': 'writer', 'odt': 'writer', 'rtf': 'writer',
    'xlsx': 'calc', 'ods': 'calc',
    'pptx': 'impress', 'odp': 'impress',
}
FORBIDDEN_PDF = {"/AA", "/JS", "/JavaScript", "/Launch", "/EmbeddedFile", "/EmbeddedFiles",
                 "/RichMedia", "/Sound", "/Movie", "/SubmitForm", "/GoToR", "/XFA", "/AcroForm", "/URI"}
PROFILE = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
 <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
  <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
  <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
 </item>
 <item oor:path="/org.openoffice.Office.Writer/Content/Update">
  <prop oor:name="Link" oor:op="fuse"><value>2</value></prop>
 </item>
 <item oor:path="/org.openoffice.Office.Calc/Content/Update">
  <prop oor:name="Link" oor:op="fuse"><value>2</value></prop>
 </item>
</oor:items>"""


def refuse_active_pdf(node):
    stack = [node]
    while stack:
        value = stack.pop()
        if isinstance(value, dict):
            require(not FORBIDDEN_PDF.intersection(value))
            stack.extend(value.values())
        elif isinstance(value, list):
            stack.extend(value)
        elif isinstance(value, str):
            require(value not in FORBIDDEN_PDF)


def convert(data, extension):
    with tempfile.TemporaryDirectory(prefix="document-", dir="/tmp") as workdir:
        work = Path(workdir)
        profile = work / "profile"
        (profile / "user").mkdir(parents=True)
        (profile / "user" / "registrymodifications.xcu").write_text(PROFILE, encoding="utf-8")
        source = work / ("source." + extension)
        source.write_bytes(conversion_copy(data, extension) if extension in OOXML else data)
        options = {
            "SinglePageSheets": {"type": "boolean", "value": "false"},
            "ExportHiddenSlides": {"type": "boolean", "value": "false"},
            "ExportFormFields": {"type": "boolean", "value": "false"},
            "ExportBookmarks": {"type": "boolean", "value": "false"},
            "IsAddStream": {"type": "boolean", "value": "false"},
        }
        subprocess.run(["soffice", "-env:UserInstallation=" + profile.as_uri(), "--headless", "--norestore",
                        "--nodefault", "--convert-to", "pdf:" + FILTERS[extension] + "_pdf_Export:" + json.dumps(options),
                        "--outdir", workdir, str(source)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=40, check=True, cwd=workdir,
                       env={**os.environ, "HOME": workdir, "TMPDIR": workdir})
        result = work / "source.pdf"
        require(result.is_file() and 0 < result.stat().st_size <= MAX_PREVIEW_BYTES)
        pdf = inspect_pdf(result)
        if remove_annotations(work, result, pdf):
            result = work / "sans-liens.pdf"
            pdf = inspect_pdf(result)
        refuse_active_pdf(pdf["qpdf"])
        return result.read_bytes()


def conversion_copy(data, extension):
    """Copie Office remise à LibreOffice. Seule cette copie temporaire est modifiée ; l'original stocké reste identique.

    - Certains outils écrivent <ns0:Types xmlns:ns0="...">, XML valide accepté par Microsoft Office,
      mais que LibreOffice 24.2 ne reconnaît pas (« source file could not be loaded ») : le préfixe est retiré.
    - L'audio et la vidéo d'une présentation sont vidés : un aperçu PDF ne les joue pas, LibreOffice ne les lit
      donc jamais et ne les recopie pas dans le PDF. L'image d'aperçu de la vidéo reste affichée.
    """
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        types = archive.read("[Content_Types].xml")
        prefixed = re.search(rb"<[A-Za-z_][\w.-]*:Types\b", types[:512])
        replaced = {item.filename: b"" for item in archive.infolist()
                    if extension == "pptx" and PRESENTATION_MEDIA.fullmatch(item.filename.casefold())}
        if prefixed:
            ElementTree.register_namespace("", PACKAGE_TYPES)
            replaced["[Content_Types].xml"] = ElementTree.tostring(read_xml(types), encoding="utf-8", xml_declaration=True)
        if not replaced:
            return data
        result = io.BytesIO()
        with zipfile.ZipFile(result, "w") as copy:
            for item in archive.infolist():
                copy.writestr(item, replaced[item.filename] if item.filename in replaced else archive.read(item))
        return result.getvalue()


def inspect_pdf(path):
    with (path.parent / "inspect.json").open("w+b") as info:
        subprocess.run(["qpdf", "--json", "--json-stream-data=none", str(path)],
                       stdin=subprocess.DEVNULL, stdout=info, stderr=subprocess.DEVNULL, timeout=5, check=True)
        require(info.tell() <= 8 * 1024 * 1024)
        info.seek(0)
        pdf = json.load(info)
    require(not pdf["encrypt"]["encrypted"] and len(pdf["pages"]) > 0)
    require(len(pdf["pages"]) <= MAX_PAGES, PAGES)
    require(sum(len(group) for group in pdf["qpdf"]) <= 4096)
    return pdf


def remove_annotations(work, path, pdf):
    """Retire les annotations que LibreOffice crée pour les hyperliens (/Link) et les médias (/Screen).

    L'aperçu est affiché sous forme d'images : un lien ou un lecteur multimédia y serait inutile. Les retirer
    évite d'assouplir le refus de /URI et de /EmbeddedFile, qui reste contrôlé sur le PDF final.
    qpdf n'écrit plus les objets devenus orphelins, dont le média incorporé par le lecteur.
    """
    objects = pdf["qpdf"][1]
    links = {key[4:] for key, item in objects.items()
             if isinstance(item.get("value"), dict) and item["value"].get("/Subtype") in ("/Link", "/Screen")}
    if not links:
        return False
    updates = {}
    for key, item in objects.items():
        page = item.get("value")
        if isinstance(page, dict) and page.get("/Type") == "/Page" and "/Annots" in page:
            annots = page["/Annots"]
            require(isinstance(annots, list))  # Un tableau indirect n'est pas attendu de LibreOffice.
            kept = [ref for ref in annots if ref not in links]
            if len(kept) != len(annots):
                page = {name: value for name, value in page.items() if name != "/Annots"}
                if kept:
                    page["/Annots"] = kept
                updates[key] = {"value": page}
    (work / "liens.json").write_text(json.dumps({"qpdf": [pdf["qpdf"][0], updates]}), encoding="utf-8")
    subprocess.run(["qpdf", str(path), "--update-from-json=" + str(work / "liens.json"), str(work / "sans-liens.pdf")],
                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, check=True)
    return True


def read_exact(connection, length):
    data = bytearray(length)
    remaining = memoryview(data)
    while remaining:
        count = connection.recv_into(remaining)
        if not count:
            raise InvalidDocument()
        remaining = remaining[count:]
    return data


class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        self.request.settimeout(8)
        response = b""
        try:
            magic, operation, extension, size = HEADER.unpack(read_exact(self.request, HEADER.size))
            require(magic == MAGIC)
            if operation == 0:
                require(size == 0)
            else:
                extension = extension.rstrip(b"\0").decode("ascii")
                require(operation in (1, 2) and extension in FILTERS and size > 0)
                require(size <= (MAX_BYTES if extension in PRESENTATIONS else MAX_DOCUMENT_BYTES), LIMITS)
                data = read_exact(self.request, size)
                validate_document(data, extension)
                if operation == 2:
                    try:
                        response = convert(data, extension)
                    except InvalidDocument as error:
                        # Seul le nombre de pages est un refus métier ; les autres anomalies de l'aperçu
                        # restent des échecs techniques (statut 2), sans motif transmis.
                        if error.reason != PAGES:
                            raise OSError("Aperçu refusé.") from error
                        raise
                    except (ValueError, KeyError) as error:
                        raise OSError("Aperçu refusé.") from error
            status = 0
        # Un refus renvoie un octet de motif (validation.CORRUPT…LIMITS) que le serveur traduit en message.
        except InvalidDocument as error:
            status, response = 1, bytes([error.reason])
        except (zipfile.BadZipFile, zlib.error, ElementTree.ParseError, UnicodeError):
            status, response = 1, bytes([CORRUPT])
        except (ValueError, KeyError, NotImplementedError):
            status, response = 1, bytes([STRUCTURE])
        except (OSError, subprocess.SubprocessError):
            status = 2
        try:
            self.request.sendall(REPLY.pack(MAGIC, status, len(response)))
            if response:
                self.request.sendall(response)
        except OSError:
            pass


if __name__ == "__main__":
    if sys.argv[1:] == ["health"]:
        with socket.socket(socket.AF_UNIX) as client:
            client.settimeout(2)
            client.connect(SOCKET)
            client.sendall(HEADER.pack(MAGIC, 0, b"", 0))
            sys.exit(0 if read_exact(client, REPLY.size) == REPLY.pack(MAGIC, 0, 0) else 1)
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_BYTES, MAX_BYTES))
    os.umask(0o007)
    Path(SOCKET).unlink(missing_ok=True)
    with socketserver.UnixStreamServer(SOCKET, Handler) as server:
        os.chmod(SOCKET, 0o660)
        os.umask(0o077)
        server.serve_forever()
