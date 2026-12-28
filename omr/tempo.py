"""PDF에 글자로 적힌 빠르기(♩ = 118)를 읽어 인식 결과(MusicXML)에 넣는다.

스캔 그림이 아닌 PDF는 빠르기가 글자로 들어 있다(시험 악보 132개 중 93개). 인식 방식(벡터·Audiveris·TAB)과 상관없이
마지막에 한 번 부르고, 단 위치(layout.json)로 어느 마디의 빠르기인지 찾는다.
"""
import json
import os
import re
import xml.etree.ElementTree as ET

# 음표 글자 → 4분음표의 몇 배. Maestro 등 옛 글꼴은 로마자 자리, 새 글꼴(SMuFL)은 전용 자리에 음표가 있다
_OLD = {"w": 4.0, "h": 2.0, "q": 1.0, "e": 0.5, "x": 0.25}
_SMUFL = {0xECA2: 4.0, 0xECA3: 2.0, 0xECA4: 2.0, 0xECA5: 1.0, 0xECA6: 1.0, 0xECA7: 0.5, 0xECA8: 0.5, 0xECA9: 0.25, 0xECAA: 0.25,
          0xE1D3: 2.0, 0xE1D5: 1.0, 0xE1D7: 0.5, 0xE1D9: 0.25, 0x2669: 1.0, 0x266A: 0.5, 0x1D15E: 2.0, 0x1D15F: 1.0, 0x1D160: 0.5}
_DOTS = {0xECB7, 0xE1E7, 0x1D16D}
_MUSIC_FONTS = re.compile(r"maestro|opus|petrucci|sonata|engraver|jazz|finale|bravura|leland|broadway|music|emmentaler|gonville|inkpen|helsinki", re.I)
_NUMBER = re.compile(r"^\s*=\s*(?:ca?\.?\s*|약\s*)?(\d{2,3}(?:\.\d+)?)(?!\s*[/:\d])")
_BPM = re.compile(r"\bbpm\s*[:=]?\s*(\d{2,3})\b|\b(\d{2,3})\s*bpm\b", re.I)
LOW, HIGH = 30, 300


def parse(chars):
    """한 줄의 글자 [(글자, 글꼴 이름)] → 4분음표 기준 빠르기. 빠르기 표시가 아니면 None"""
    text = "".join(c for c, _ in chars)
    m = _BPM.search(text)
    if m:
        v = float(m.group(1) or m.group(2))
        return v if LOW <= v <= HIGH else None
    for i, (c, _) in enumerate(chars):
        if c != "=":
            continue
        m = _NUMBER.match(text[i:])
        if not m:
            continue
        # '=' 바로 앞의 음표 (빈칸·점은 건너뛴다). 음표가 없으면 빠르기인지 알 수 없다
        dot = False
        for ch, font in reversed(chars[:i]):
            code = ord(ch)
            if code in _DOTS or (ch in ".k" and _MUSIC_FONTS.search(font)):
                dot = True
            elif ch.isspace() or code == 0xF020 or ch in "().":
                continue
            else:
                low = chr(code - 0xF000) if 0xF000 < code < 0xF100 else ch
                unit = _SMUFL.get(code) or (_OLD.get(low.lower()) if _MUSIC_FONTS.search(font) else None)
                if unit is None:
                    break
                v = float(m.group(1)) * unit * (1.5 if dot else 1)
                return v if LOW <= v <= HIGH else None
        break
    return None


def read(pdf_path):
    """[(쪽, x, y, 빠르기)] — x·y는 쪽 너비·높이에 대한 비율, 위에서부터"""
    if not pdf_path.lower().endswith(".pdf"):
        return []
    import pymupdf
    out = []
    with pymupdf.open(pdf_path) as doc:
        for n, page in enumerate(doc):
            w, h = page.rect.width or 1, page.rect.height or 1
            for block in page.get_text("dict")["blocks"]:
                for line in block.get("lines", []):
                    spans = sorted(line["spans"], key=lambda s: s["bbox"][0])
                    v = parse([(c, s["font"]) for s in spans for c in s["text"]])
                    if v:
                        x0, y0, _, y1 = line["bbox"]
                        out.append((n, x0 / w, (y0 + y1) / 2 / h, v))
    return sorted(out, key=lambda t: (t[0], t[2], t[1]))


def place(marks, systems):
    """빠르기 표시를 마디에 붙인다: 바로 아래 단에서 그 가로 자리의 마디. {마디 순번: 빠르기}"""
    out = {}
    for page, x, y, v in marks:
        below = [s for s in systems if s[0] == page and s[1] >= 0 and s[1] > y - 0.005]
        if below:
            s = min(below, key=lambda s: s[1])
            xs = s[5] if len(s) > 5 and s[5] else None
            # 표시는 그 마디의 세로줄보다 살짝 왼쪽에서 시작하기도 한다
            k = max((i for i in range(s[4]) if xs[i] <= x + 0.015), default=0) if xs else 0
            # 곡 첫 단의 첫 표시는 첫 마디 것이다 (여러 마디 쉼표를 펼치면 마디 칸이 좁아 가로 자리가 어긋난다)
            if s[3] == 0 and not out and x < 0.3:
                k = 0
            out.setdefault(s[3] + k, v)
        elif not systems and page == 0 and y < 0.5:
            out.setdefault(0, v)            # 단 위치를 모르면 첫 쪽 위쪽의 표시만 곡 빠르기로
    # 단 위치를 못 찾은 첫 단의 표시
    if marks and not out and marks[0][0] == 0 and marks[0][2] < 0.5:
        out[0] = marks[0][3]
    return out


def add(pdf_path, xml_path):
    """넣은 빠르기 {마디 순번: 빠르기}. 인식기가 같은 마디에 읽어 둔 빠르기는 글자로 읽은 값으로 바꾼다"""
    marks = read(pdf_path)
    if not marks:
        return {}
    systems = []
    lay = os.path.splitext(xml_path)[0] + ".layout.json"
    if os.path.exists(lay):
        with open(lay, encoding="utf-8") as f:
            systems = json.load(f)
        systems = systems.get("systems", []) if isinstance(systems, dict) else systems
    tempos = place(marks, systems)
    tree = ET.parse(xml_path)
    part = tree.getroot().find("part")
    if part is None:
        return {}
    measures = part.findall("measure")
    done = {}
    for i, v in sorted(tempos.items()):
        if i >= len(measures):
            continue
        m = measures[i]
        for d in m.findall("direction"):
            if d.find("direction-type/metronome") is not None or (d.find("sound") is not None and d.find("sound").get("tempo")):
                m.remove(d)
        value = f"{v:g}"
        d = ET.Element("direction", placement="above")
        met = ET.SubElement(ET.SubElement(d, "direction-type"), "metronome")
        ET.SubElement(met, "beat-unit").text = "quarter"
        ET.SubElement(met, "per-minute").text = value
        ET.SubElement(d, "sound", tempo=value)
        at = next((k + 1 for k, e in reversed(list(enumerate(m))) if e.tag in ("attributes", "print") and
                   all(x.tag in ("attributes", "print", "barline") for x in m[:k])), 0)
        m.insert(at, d)
        done[i] = v
    if done:
        tree.write(xml_path, encoding="utf-8", xml_declaration=True)
    return done
