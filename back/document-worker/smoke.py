"""Vérification de la conversion réelle et des frontières de validation."""

import io
import json
import os
import re
import socket
import struct
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path

from validation import ACTIVE, CORRUPT, EMBEDDED, ENCRYPTED, LIMITS, PAGES, STRUCTURE
from worker import HEADER, MAGIC, MAX_BYTES, MAX_PAGES, REPLY, SOCKET, read_exact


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


def stalled(extension, size, sent):
    """En-tête complet puis données incomplètes, client muet : le worker répond seul à l'expiration."""
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(30)
        sock.connect(SOCKET)
        sock.sendall(HEADER.pack(MAGIC, 2, extension.encode(), size) + sent)
        start = time.monotonic()
        magic, status, length = REPLY.unpack(read_exact(sock, REPLY.size))
        assert magic == MAGIC
        return status, read_exact(sock, length), time.monotonic() - start


def interrupted(extension, size, sent):
    """Le client disparaît au milieu de l'envoi, sans attendre de réponse."""
    with socket.socket(socket.AF_UNIX) as sock:
        sock.connect(SOCKET)
        sock.sendall(HEADER.pack(MAGIC, 2, extension.encode(), size) + sent)


def healthy():
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(10)
        sock.connect(SOCKET)
        sock.sendall(HEADER.pack(MAGIC, 0, b"", 0))
        return read_exact(sock, REPLY.size) == REPLY.pack(MAGIC, 0, 0)


def work_directories():
    """Répertoires de conversion du worker (tempfile, préfixe « document- ») restés dans /tmp."""
    return sorted(name for name in os.listdir("/tmp") if name.startswith("document-"))


def isolation():
    """Protections observées depuis le conteneur pendant l'exécution, et non dans la configuration Compose."""
    status = Path("/proc/self/status").read_text()
    assert os.getuid() == 10001 and os.getgid() == 10001, "utilisateur non privilégié"
    assert re.search(r"^NoNewPrivs:\s+1$", status, re.M) and re.search(r"^CapEff:\s+0+$", status, re.M)
    assert os.listdir("/sys/class/net") == ["lo"], "aucune interface réseau hors boucle locale"
    mounts = {fields[1]: fields for fields in (line.split() for line in Path("/proc/mounts").read_text().splitlines())}
    assert "ro" in mounts["/"][3].split(","), "racine en lecture seule"
    assert mounts["/tmp"][2] == "tmpfs" and {"noexec", "nosuid", "nodev"} <= set(mounts["/tmp"][3].split(","))
    assert re.search(r"^Max open files\s+128\s+128", Path("/proc/1/limits").read_text(), re.M)
    cgroup = {name: Path("/sys/fs/cgroup", name).read_text().strip() for name in ("pids.max", "memory.max", "memory.swap.max")}
    assert cgroup == {"pids.max": "48", "memory.max": str(1280 * 1024 * 1024), "memory.swap.max": "0"}, cgroup
    # Le service plafonne lui-même la taille des fichiers qu'il écrit (RLIMIT_FSIZE), hérité par LibreOffice.
    service = [pid for pid in os.listdir("/proc") if pid.isdigit()
               and Path("/proc", pid, "cmdline").read_bytes() == b"python3\0/app/worker.py\0"]
    assert len(service) == 1, service
    assert re.search(rf"^Max file size\s+{MAX_BYTES}\s+{MAX_BYTES}", Path("/proc", service[0], "limits").read_text(), re.M)
    print("isolation : utilisateur 10001, sans capacité, no-new-privileges, réseau absent, racine en lecture seule, "
          "/tmp noexec ; noyau : 48 processus, 1280 Mio sans swap, 128 fichiers, 50 Mio par fichier écrit", flush=True)


def failures(work, originals):
    """Erreurs de transport et d'aperçu, puis reprise : le worker traite une requête à la fois."""
    docx = originals["docx"]
    # Sans signature ZIP, le format est refusé ; une archive endommagée est signalée comme corrompue.
    assert request(1, "docx", b"Ceci n'est pas une archive Office. " * 20) == (1, bytes([STRUCTURE])), "contenu non ZIP"
    assert request(1, "odt", b"PK" + bytes(200)) == (1, bytes([CORRUPT])), "archive endommagée"
    assert announced("docx", 0) == (1, bytes([STRUCTURE])), "fichier vide"
    print("contenu non ZIP, archive endommagée et fichier vide refusés avec leur motif", flush=True)

    interrupted("docx", len(docx), docx[: len(docx) // 2])
    assert healthy(), "disponible après une interruption"
    status, reason, seconds = stalled("docx", len(docx), docx[:10])
    assert status == 2 and reason == b"" and 7 <= seconds <= 12, (status, reason, seconds)
    assert healthy() and work_directories() == []
    print(f"interruption de l'envoi puis client muet : statut 2 après {seconds:.1f} s, service disponible", flush=True)

    # Au-delà de MAX_PAGES pages, LibreOffice convertit puis l'aperçu est refusé avec le motif PAGES (statut 1).
    break_style = ('<style:style style:name="Saut" style:family="paragraph"><style:paragraph-properties '
                   'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" fo:break-before="page"/></style:style>')

    def long_document(count):
        pages = "".join(f'<text:p text:style-name="Saut">Page {number}</text:p>' for number in range(1, count + 1))
        raw = flat_document(pages, "text").replace("<office:automatic-styles>", "<office:automatic-styles>" + break_style)
        return from_libreoffice(work, raw, "fodt", "odt")

    at_limit = long_document(MAX_PAGES)
    status, pdf = request(2, "odt", at_limit)
    assert status == 0, "aperçu de 200 pages"
    (work / "limite.pdf").write_bytes(pdf)
    info = json.loads(subprocess.check_output(["qpdf", "--json", "--json-key=pages", str(work / "limite.pdf")], timeout=10))
    assert len(info["pages"]) == MAX_PAGES, len(info["pages"])
    beyond = long_document(MAX_PAGES + 1)
    assert request(1, "odt", beyond)[0] == 0, "validation du document long"
    start = time.monotonic()
    assert request(2, "odt", beyond) == (1, bytes([PAGES])), "aperçu de plus de 200 pages"
    assert work_directories() == [], work_directories()
    print(f"aperçu de {MAX_PAGES} pages produit ; {MAX_PAGES + 1} pages refusé (motif {PAGES}) en "
          f"{time.monotonic() - start:.2f} s, /tmp nettoyé", flush=True)

    status, pdf = request(2, "docx", docx)
    assert status == 0 and pdf.startswith(b"%PDF-") and work_directories() == []
    print("conversion réussie après les échecs, aucun répertoire de travail restant", flush=True)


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
    started = time.monotonic()
    isolation()
    assert work_directories() == [], "/tmp doit être vide avant la recette"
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
        assert work_directories() == [], work_directories()
        failures(work, originals)
    print(f"document-worker : recette terminée en {time.monotonic() - started:.1f} s", flush=True)


run()
