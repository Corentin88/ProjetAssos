"""Inspection des conteneurs en mémoire bornée, sans extraction sur disque."""

import io
import posixpath
import re
import stat
import zipfile
from xml.etree import ElementTree as ET

MAX_EXPANDED = 64 * 1024 * 1024
MAX_PART = 16 * 1024 * 1024
PACKAGE_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types"
RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships"
OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
ODF_OFFICE = "urn:oasis:names:tc:opendocument:xmlns:office:1.0"
ODF_MANIFEST = "urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"
OOXML = {
    "docx": ("word/document.xml", "wordprocessingml.document", "document", "wordprocessingml"),
    "xlsx": ("xl/workbook.xml", "spreadsheetml.sheet", "workbook", "spreadsheetml"),
    "pptx": ("ppt/presentation.xml", "presentationml.presentation", "presentation", "presentationml"),
}
ODF = {"odt": "text", "ods": "spreadsheet", "odp": "presentation"}
ACTIVE_PART = re.compile(r"(?:activex|vbaproject|vbadata|macros?|scripts?|external(?:links|references)|embeddings|customui|oleobject|connections|querytable|webextension)", re.I)
ACTIVE_FORMULA = re.compile(r"(?:\||\[[^]]+\][^!]+!|\b(?:DDE|WEBSERVICE|RTD|HYPERLINK|CALL|REGISTER\.ID|EXEC|IMPORTDATA)\s*\()", re.I)
ACTIVE_XML = {"oleobject", "object", "object-ole", "plugin", "applet", "script", "scripts", "event-listener",
              "instructiontext", "instrtext", "fldsimple", "ddelink", "externalreference", "control"}
# Parties binaires passives produites par Office : réglages d'imprimante (DEVMODE) et polices incorporées.
# Leur emplacement est imposé ; elles ne sont lues que par LibreOffice dans le worker isolé.
PASSIVE_BINARY = re.compile(r"(?:(?:word|xl|ppt)/printersettings/printersettings[0-9]{1,4}\.bin"
                            r"|ppt/fonts/[^/]{1,64}\.fntdata|word/fonts/[^/]{1,64}\.odttf)")
HYPERLINK = OFFICE_REL + "hyperlink"
# Un lien hypertexte n'est suivi que sur clic de l'utilisateur ; aucun contenu distant n'est chargé.
HYPERLINK_TARGET = re.compile(r'(?:https?://|mailto:|tel:)[^\s\\<>"\x00-\x1f]{1,2040}', re.I)
RASTER_EXTENSIONS = (".png", ".jpg", ".jpeg", ".gif")
# Office identifie une image par son contenu, pas par son extension : une photo JPEG nommée « image49.png »
# est courante après un copier-coller. Toute image matricielle doit seulement porter l'une de ces signatures.
RASTER_SIGNATURES = (b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF8")
# Audio et vidéo intégrés à une présentation : conteneurs passifs reconnus par leur signature, uniquement dans
# ppt/media/. LibreOffice n'en lit pas le contenu pour l'export PDF (pas de module multimédia dans le worker) :
# seule l'image d'aperçu de la vidéo, contrôlée comme les autres images, figure dans le PDF.
PRESENTATION_MEDIA = re.compile(r"ppt/media/[^/]{1,64}\.(?:mp4|m4v|mov|m4a|mp3|wav)")


def is_presentation_media(body):
    return (body[4:8] == b"ftyp" or body.startswith(b"ID3") or body[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2")
            or (body.startswith(b"RIFF") and body[8:12] == b"WAVE"))


# Motifs de refus transmis au serveur, qui les traduit en messages pour l'administrateur.
CORRUPT, STRUCTURE, ENCRYPTED, ACTIVE, EMBEDDED, LIMITS = range(1, 7)
# Aperçu produit au-delà de 200 pages : limite métier connue seulement après conversion, sans danger pour l'original.
PAGES = 7
EMBEDDED_PART = re.compile(r"embeddings|oleobject", re.I)


class InvalidDocument(ValueError):
    def __init__(self, reason=STRUCTURE):
        super().__init__(reason)
        self.reason = reason


def require(condition, reason=STRUCTURE):
    if not condition:
        raise InvalidDocument(reason)


def check_path(name):
    require(len(name) <= 255 and '\x00' not in name and '\\' not in name
            and ':' not in name and '%' not in name and not name.startswith('/')
            and all(part not in ('', '.', '..') for part in name.rstrip('/').split('/')))


def read_xml(data):
    encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
    text = data.decode(encoding)
    declared = re.search(r"""<\?xml[^?]*\bencoding\s*=\s*(['"])(.*?)\1""", text[:256], re.I)
    require(not declared or declared[2].lower() in ('utf-8', 'utf-16', 'utf-16le', 'utf-16be'))
    require(not re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", text, re.I))
    root = ET.fromstring(text)
    for node in root.iter():
        local = node.tag.rsplit('}', 1)[-1].lower()
        require(local not in ACTIVE_XML or (local == "scripts" and not len(node) and not node.attrib and not (node.text or "").strip()),
                EMBEDDED if "object" in local else ACTIVE)
        if local in ("f", "formula"):
            require(not ACTIVE_FORMULA.search(node.text or ""), ACTIVE)
        for attr, value in node.attrib.items():
            attr = attr.rsplit('}', 1)[-1].lower()
            if attr in ("href", "src"):
                require(':' not in value and '\\' not in value and '%' not in value and not value.startswith('/')
                        and '..' not in value.split('/'), ACTIVE)
            if attr == "formula":
                require(not ACTIVE_FORMULA.search(value), ACTIVE)
    return root


def validate_relationships(root, part, names):
    require(root.tag == "{" + RELATIONSHIPS + "}Relationships")
    base = posixpath.dirname(posixpath.dirname(part))
    for relation in root:
        target = relation.get("Target", "")
        kind = relation.get("Type", "")
        if kind == HYPERLINK and relation.get("TargetMode") == "External":
            require(relation.tag == "{" + RELATIONSHIPS + "}Relationship" and HYPERLINK_TARGET.fullmatch(target))
            continue
        require(relation.tag == "{" + RELATIONSHIPS + "}Relationship" and target)
        # Une relation externe autre qu'un lien hypertexte ferait charger une ressource distante.
        require(relation.get("TargetMode", "Internal") == "Internal" and not ACTIVE_PART.search(kind)
                and not any(char in target for char in (':', '\\', '%', '?', '\0')) and not target.startswith('//'),
                EMBEDDED if EMBEDDED_PART.search(kind) else ACTIVE)
        filename = target.split('#', 1)[0]
        resolved = posixpath.normpath(filename.lstrip('/') if filename.startswith('/') else posixpath.join(base, filename))
        require(resolved in names, CORRUPT)


def validate_archive(data, extension):
    # Office place un document protégé par mot de passe dans un conteneur OLE contenant « EncryptedPackage ».
    require(not (data.startswith(b"\xd0\xcf\x11\xe0") and "EncryptedPackage".encode("utf-16le") in data), ENCRYPTED)
    require(data.startswith(b"PK\x03\x04"))
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        require(0 < len(entries) <= 2048 and sum(item.file_size for item in entries) <= MAX_EXPANDED, LIMITS)
        seen = set()
        names = {item.filename for item in entries if not item.is_dir()}
        if extension in ODF and 'META-INF/manifest.xml' in names:
            # Les parties d'un ODF chiffré sont illisibles : le manifeste est lu d'abord pour nommer la vraie cause.
            manifest = archive.getinfo('META-INF/manifest.xml')
            require(manifest.file_size <= MAX_PART, LIMITS)
            require(b'encryption-data' not in archive.read(manifest), ENCRYPTED)
        inspected = {}
        for item in entries:
            name = item.orig_filename
            check_path(name)
            lower = name.casefold().rstrip('/')
            mode = stat.S_IFMT(item.external_attr >> 16)
            media = extension == "pptx" and PRESENTATION_MEDIA.fullmatch(lower)
            # Une vidéo dépasse souvent 16 Mio ; elle reste bornée par le total décompressé de l'archive.
            limit = MAX_EXPANDED if media else MAX_PART
            require(not item.flag_bits & (1 | 64), ENCRYPTED)
            require(item.file_size <= limit, LIMITS)
            require(lower not in seen and mode in (0, stat.S_IFREG, stat.S_IFDIR)
                    and not item.flag_bits & 8192 and item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
            seen.add(lower)
            if item.is_dir():
                # PowerPoint laisse parfois une entrée de dossier vide (« ppt/embeddings/ ») : sans contenu, elle
                # est inoffensive. Tout fichier placé dans un tel dossier reste refusé ci-dessous.
                require(item.file_size == 0)
                continue
            require(not ACTIVE_PART.search(lower), EMBEDDED if EMBEDDED_PART.search(lower) else ACTIVE)
            # zipfile vérifie le CRC et les recouvrements lors de la lecture intégrale.
            with archive.open(item) as part:
                body = part.read(limit + 1)
            require(len(body) == item.file_size, CORRUPT)
            suffix = '.rels' if lower.endswith('.rels') else posixpath.splitext(lower)[1]
            if suffix in ('.xml', '.rels') or (extension in ODF and name == 'manifest.rdf'):
                root = read_xml(body)
                if suffix == '.rels':
                    validate_relationships(root, name, names)
                if name in ('[Content_Types].xml', '_rels/.rels', 'content.xml', 'META-INF/manifest.xml') or any(name == fmt[0] for fmt in OOXML.values()):
                    inspected[name] = root
            elif name == 'mimetype' and extension in ODF:
                require(item == entries[0] and item.compress_type == zipfile.ZIP_STORED
                        and body == ('application/vnd.oasis.opendocument.' + ODF[extension]).encode())
            elif extension in OOXML and PASSIVE_BINARY.fullmatch(lower):
                pass
            elif media:
                require(is_presentation_media(body), EMBEDDED)
            else:
                require(suffix in RASTER_EXTENSIONS and body.startswith(RASTER_SIGNATURES), EMBEDDED)

        if extension in OOXML:
            main, content, tag, namespace = OOXML[extension]
            types = inspected['[Content_Types].xml']
            require(types.tag == "{" + PACKAGE_TYPES + "}Types"
                    and inspected[main].tag == "{http://schemas.openxmlformats.org/" + namespace + "/2006/main}" + tag)
            overrides, defaults = [], []
            for entry in types:
                kind = entry.get("ContentType", "")
                require(not ACTIVE_PART.search(kind) and "macroenabled" not in kind.lower(), ACTIVE)
                if entry.get("PartName") == '/' + main:
                    overrides.append(kind)
                if (entry.get("Extension") or "").lower() == "xml":
                    defaults.append(kind)
            # Règle OPC : une déclaration Override prime ; sinon le type par défaut de l'extension s'applique.
            require(len(overrides) <= 1 and len(defaults) <= 1)
            effective = overrides or defaults
            require(effective == ['application/vnd.openxmlformats-officedocument.' + content + '.main+xml'])
            main_rel = [item.get("Target") for item in inspected['_rels/.rels'] if item.get("Type") == OFFICE_REL + 'officeDocument']
            require(len(main_rel) == 1 and (main_rel[0] or "").lstrip('/') == main)
        else:
            require('mimetype' in names)
            kind = ODF[extension]
            ns = '{' + ODF_OFFICE + '}'
            require(inspected['content.xml'].tag == ns + 'document-content'
                    and inspected['content.xml'].find(ns + 'body/' + ns + kind) is not None)
            manifest_ns = '{' + ODF_MANIFEST + '}'
            manifest = inspected['META-INF/manifest.xml']
            require(manifest.tag == manifest_ns + 'manifest')
            roots = [element.get(manifest_ns + 'media-type') for element in manifest if element.get(manifest_ns + 'full-path') == '/']
            require(roots == ['application/vnd.oasis.opendocument.' + kind])


# Sous-ensemble RTF passif. Toute destination ou commande inconnue est refusée.
RTF_WORDS = set("""
rtf ansi mac pc pca ansicpg deff deflang deflangfe uc u upr ud fonttbl f fnil froman fswiss fmodern fcharset fprq
colortbl red green blue stylesheet s cs sbasedon snext additiv Normal b i ul ulnone strike fs cf highlight plain
pard par line tab ql qr qc qj li ri fi sa sb sl slmult tx ltrpar rtlpar ltrch rtlch lang langfe loch hich dbch
widowctrl nowidctlpar keep keepn outlinelevel nosupersub super sub up dn paperw paperh margl margr margt margb
landscape sectd sect page header footer headery footery pgwsxn pghsxn cols colno
info title author subject keywords generator creatim revtim yr mo dy hr min sec version edmins nofpages nofwords nofchars
trowd cellx intbl cell row trleft trrh trgaph clvertalt clvertalc clvertalb clbrdrt clbrdrl clbrdrb clbrdrr brdrs brdrw
""".split())
RTF_TOKEN = re.compile(rb"\\([A-Za-z]+)(-?[0-9]{1,9})? ?|\\'([0-9a-fA-F]{2})|\\([\\{}*~_\-])|([{}])|([^\\{}]+)")


def validate_rtf(data):
    data = data.strip()
    require(data.startswith(b'{\\rtf1') and data.endswith(b'}') and len(data) <= 4 * 1024 * 1024)
    offset = 0
    depth = 0
    while offset < len(data):
        token = RTF_TOKEN.match(data, offset)
        require(token is not None)
        word, argument, _, _, brace, plain = token.groups()
        if word:
            require(word.decode().lower() in RTF_WORDS and depth > 0)
            if word.lower() == b'ansicpg':
                require(argument == b'1252')
        elif brace:
            depth += 1 if brace == b'{' else -1
            require(0 <= depth <= 64 and (depth > 0 or token.end() == len(data)))
        elif plain:
            require(not re.search(rb'[\x00-\x08\x0b\x0c\x0e-\x1f]', plain))
        offset = token.end()
    require(depth == 0)


def validate_document(data, extension):
    if extension == 'rtf':
        validate_rtf(data)
    else:
        require(extension in OOXML or extension in ODF)
        validate_archive(data, extension)
