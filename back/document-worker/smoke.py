"""Vérification de la conversion réelle et des frontières de validation."""

import io
import json
import re
import socket
import struct
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path

from validation import ACTIVE, CORRUPT, EMBEDDED, ENCRYPTED, LIMITS
from worker import HEADER, MAGIC, MAX_BYTES, REPLY, SOCKET, read_exact


def request(operation, extension, data):
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(55)
        sock.connect(SOCKET)
        sock.sendall(HEADER.pack(MAGIC, operation, extension.encode(), len(data)))
        sock.sendall(data)
        magic, status, size = REPLY.unpack(read_exact(sock, REPLY.size))
        assert magic == MAGIC and size <= MAX_BYTES
        return status, read_exact(sock, size)


def announced(extension, size):
    """Annonce une taille sans envoyer le contenu : le worker refuse dès l'en-tête."""
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(10)
        sock.connect(SOCKET)
        sock.sendall(HEADER.pack(MAGIC, 1, extension.encode(), size))
        _, status, length = REPLY.unpack(read_exact(sock, REPLY.size))
        return status, read_exact(sock, length)


def flat_document(body, kind):
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
 xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
 xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
 xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
 xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
 xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"
 office:mimetype="application/vnd.oasis.opendocument.{kind}" office:version="1.3">
 <office:automatic-styles><style:style style:name="Hidden" style:family="table">
 <style:table-properties table:display="false"/></style:style></office:automatic-styles>
 <office:body><office:{kind}>{body}</office:{kind}></office:body>
</office:document>"""


def sheet(name, hidden=False):
    style = ' table:style-name="Hidden"' if hidden else ''
    return f"""<table:table table:name="{name}"{style}><table:table-row>
    <table:table-cell office:value-type="string"><text:p>{name}</text:p></table:table-cell>
    </table:table-row></table:table>"""


def slide(title):
    return f"""<draw:page draw:name="{title}">
       <draw:frame svg:x="2cm" svg:y="2cm" svg:width="18cm" svg:height="2cm">
          <draw:text-box><text:p>{title}</text:p></draw:text-box>
       </draw:frame>
    </draw:page>"""


def from_libreoffice(work, raw, flat_extension, extension):
    source = work / ("lecture." + flat_extension)
    source.write_text(raw, encoding="utf-8")
    profile = (work / f"profil-{extension}").as_uri()
    subprocess.run(["soffice", "-env:UserInstallation=" + profile, "--headless", "--convert-to", extension,
                    "--outdir", str(work), str(source)], stdin=subprocess.DEVNULL,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30, check=True)
    return (work / ("lecture." + extension)).read_bytes()


def add_entry(original, name, data):
    result = io.BytesIO(original)
    with zipfile.ZipFile(result, 'a', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(name, data)
    return result.getvalue()


def replace_entry(original, name, data):
    result = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(original)) as source, zipfile.ZipFile(result, 'w', zipfile.ZIP_DEFLATED) as copy:
        for item in source.infolist():
            copy.writestr(item, data if item.filename == name else source.read(item))
    return result.getvalue()


def run():
    with tempfile.TemporaryDirectory(prefix="recette-document-") as directory:
        work = Path(directory)
        odt = flat_document("<text:p>Réunion de l’association</text:p>", "text")
        ods = flat_document(sheet("Première") + sheet("Deuxième") + sheet("Masquée", hidden=True), "spreadsheet")
        odp = flat_document(slide("Diapositive") + slide("Résumé"), "presentation")
        originals = {}
        for raw, source, extensions in ((odt, "fodt", ("odt", "docx")), (ods, "fods", ("ods", "xlsx")), (odp, "fodp", ("odp", "pptx"))):
            for extension in extensions:
                originals[extension] = from_libreoffice(work, raw, source, extension)
        originals["rtf"] = b"{\\rtf1\\ansi\\ansicpg1252 Reunion de l'association\\par}"
        for extension, original in originals.items():
            assert request(1, extension, original)[0] == 0, f"validation {extension}"
            start = time.monotonic()
            status, pdf = request(2, extension, original)
            seconds = time.monotonic() - start
            assert status == 0 and pdf.startswith(b"%PDF-"), f"conversion {extension}"
            output = work / (extension + ".pdf")
            output.write_bytes(pdf)
            info = json.loads(subprocess.check_output(["qpdf", "--json", str(output)], timeout=5))
            expected_pages = 2 if extension in ("ods", "xlsx", "odp", "pptx") else 1
            assert len(info["pages"]) == expected_pages, (extension, len(info["pages"]))
            print(f"{extension}: {expected_pages} page(s), structure validée, {seconds:.2f} s", flush=True)

        docx = originals["docx"]
        rejected = [
            ("xlsx", docx),
            ("doc", docx),
            ("docx", docx[:100]),
            ("docx", add_entry(docx, "../test.xml", b"<test/>")),
            ("docx", add_entry(docx, "word/vbaProject.bin", b"fixture inoffensive")),
            ("docx", add_entry(docx, "word/embeddings/object.bin", b"fixture inoffensive")),
            ("docx", add_entry(docx, "word/_rels/test.xml.rels", b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="test" Type="test" Target="https://example.test" TargetMode="External"/></Relationships>')),
            ("docx", add_entry(docx, "word/test.xml", b'<!DOCTYPE t [<!ENTITY x "test">]><t>&x;</t>')),
            ("docx", add_entry(docx, "word/test.xml", b"<t>" + b" " * (16 * 1024 * 1024) + b"</t>")),
            ("odt", add_entry(originals["odt"], "Data/Archive.zip", b"PK fixture inoffensive")),
            ("rtf", b"{\\rtf1{\\object fixture inoffensive}}"),
        ]
        hyperlink = ('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                     '<Relationship Id="lien" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" '
                     'Target="{}" TargetMode="External"/></Relationships>')
        rejected += [
            ("docx", add_entry(docx, "word/_rels/test.xml.rels", hyperlink.format("file:///etc/passwd").encode())),
            ("docx", add_entry(docx, "word/media/donnees.bin", b"fixture inoffensive")),
        ]
        for extension, data in rejected:
            status, reason = request(1, extension, data)
            assert status == 1 and len(reason) == 1, f"refus attendu {extension}"
        # Le motif transmis permet au serveur d'expliquer le refus à l'administrateur.
        reasons = {
            "tronqué": (CORRUPT, docx[:100]),
            "macro": (ACTIVE, rejected[4][1]),
            "objet incorporé": (EMBEDDED, rejected[5][1]),
            "partie trop volumineuse": (LIMITS, rejected[8][1]),
            "chiffré": (ENCRYPTED, b"\xd0\xcf\x11\xe0" + "EncryptedPackage".encode("utf-16le")),
        }
        for label, (expected, data) in reasons.items():
            assert request(1, "docx", data) == (1, bytes([expected])), f"motif {label}"
        print(f"{len(rejected)} refus de structure vérifiés, {len(reasons)} motifs explicites", flush=True)

        # Particularités de vrais fichiers Office, rencontrées en recette manuelle.
        linked_ods = flat_document('<table:table table:name="Liens"><table:table-row><table:table-cell office:value-type="string">'
                                   '<text:p><text:a xmlns:xlink="http://www.w3.org/1999/xlink" xlink:type="simple" '
                                   'xlink:href="https://example.test/">Site</text:a></text:p></table:table-cell></table:table-row></table:table>',
                                   "spreadsheet")
        linked = from_libreoffice(work, linked_ods, "fods", "xlsx")
        xlsx = originals["xlsx"]
        with zipfile.ZipFile(io.BytesIO(xlsx)) as archive:
            types = archive.read("[Content_Types].xml").decode()
        main = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'
        default_main = re.sub(r'<Override PartName="/xl/workbook.xml"[^>]*/>', '', types)
        default_main = re.sub(r'<Default Extension="xml" ContentType="[^"]*"/>', f'<Default Extension="xml" ContentType="{main}"/>', default_main)
        prefixed = re.sub(r'<(/?)(Types|Default|Override)\b', r'<\1ns0:\2', types).replace('xmlns=', 'xmlns:ns0=')
        pptx = originals["pptx"]
        jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"\0" * 64
        video = b"\x00\x00\x00\x18ftypmp42" + b"\0" * 64
        with_directory = io.BytesIO(pptx)
        with zipfile.ZipFile(with_directory, "a") as archive:
            archive.writestr(zipfile.ZipInfo("ppt/embeddings/"), b"")
        accepted = {
            "lien hypertexte externe": ("xlsx", linked),
            "réglages d'imprimante": ("pptx", add_entry(pptx, "ppt/printerSettings/printerSettings1.bin", b"\0" * 64)),
            "photo JPEG nommée .png": ("pptx", add_entry(pptx, "ppt/media/image49.png", jpeg)),
            "dossier d'objets vide": ("pptx", with_directory.getvalue()),
            "vidéo intégrée": ("pptx", add_entry(pptx, "ppt/media/media1.mp4", video)),
            "type principal par défaut": ("xlsx", replace_entry(xlsx, "[Content_Types].xml", default_main.encode())),
            "types préfixés": ("xlsx", replace_entry(xlsx, "[Content_Types].xml", prefixed.encode())),
        }
        for label, (extension, data) in accepted.items():
            assert request(1, extension, data)[0] == 0, f"validation {label}"
            status, pdf = request(2, extension, data)
            assert status == 0 and pdf.startswith(b"%PDF-") and b"/URI" not in pdf, f"conversion {label}"
        print(f"{len(accepted)} variantes Office réelles converties, liens retirés de l'aperçu", flush=True)

        # Une vidéo reste refusée hors d'une présentation, et sa signature est vérifiée.
        assert request(1, "pptx", add_entry(pptx, "ppt/media/media1.mp4", b"MZ" + b"\0" * 64)) == (1, bytes([EMBEDDED]))
        assert request(1, "docx", add_entry(docx, "word/media/media1.mp4", video)) == (1, bytes([EMBEDDED]))

        # 50 Mio pour une présentation, 20 Mio pour les autres documents (média stocké sans compression).
        filler = b"\x00\x00\x00\x18ftypmp42" + bytes(21 * 1024 * 1024)
        large = io.BytesIO(pptx)
        with zipfile.ZipFile(large, "a", zipfile.ZIP_STORED) as archive:
            archive.writestr("ppt/media/media1.mp4", filler)
        assert 20 * 1024 * 1024 < len(large.getvalue()) <= MAX_BYTES
        assert request(1, "pptx", large.getvalue())[0] == 0, "présentation entre 20 et 50 Mio"
        assert announced("docx", 20 * 1024 * 1024 + 1) == (1, bytes([LIMITS])), "document de plus de 20 Mio"
        assert announced("pptx", MAX_BYTES + 1) == (1, bytes([LIMITS])), "présentation de plus de 50 Mio"
        print("limites de taille vérifiées : 20 Mio par document, 50 Mio par présentation", flush=True)


run()
