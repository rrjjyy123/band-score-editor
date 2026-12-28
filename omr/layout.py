"""인식한 악보의 단(줄)이 원본 페이지의 어디에 있는지 — 편집기의 '원본 보기'가 커서 마디를 원본에서 짚어 주는 데 쓴다.

결과: {"systems": [[원본 페이지 번호, 위 y(0~1), 아래 y(0~1), 첫 마디 순번, 마디 수, 마디 경계 x(0~1) 목록, {파트 순번: [위 y, 아래 y]}], ...]}
마디 경계는 그림에서 찾은 마디선 수가 맞으면 그 자리, 아니면 MusicXML의 마디 너비 비율로 어림한다(마디 수 + 1개).
그림에서 찾은 단 수와 MusicXML 단 수가 맞지 않으면 systems는 비운다(편집기가 페이지 안에서 고르게 나눠 어림).
"""

import xml.etree.ElementTree as ET

from . import prepare as prep
from . import repeats


def page_systems(path):
    """Audiveris에 넘긴 흑백 페이지 → [(위 y, 아래 y, 왼쪽 x, 오른쪽 x, [마디선 x], [오선(위 y, 아래 y)])] (페이지 크기에 대한 비율)."""
    bw = prep._imread(path)
    h, w = float(bw.shape[0]), float(bw.shape[1])
    ink = bw == 0
    out = []
    for s in repeats._systems(bw):
        try:
            bars = [(g[0] + g[1]) / 2 / w for g in repeats._system_bars(ink, s)]
        except Exception:
            bars = []
        out.append((s["staves"][0][0] / h, s["staves"][-1][1] / h, s["x0"] / w, s["x1"] / w, bars, [(a / h, b / h) for a, b in s["staves"]]))
    return out


def bar_edges(x0, x1, bars, widths):
    """마디 경계 x (마디 수 + 1개). 그림의 마디선을 MusicXML 너비 비율로 어림한 자리에 붙이고, 가까운 마디선이 없으면 어림한 자리 그대로."""
    total = sum(widths) or 1
    edges, acc = [x0], 0.0
    for w in widths:
        acc += w
        edges.append(x0 + (x1 - x0) * acc / total)
    inner = [b for b in bars if x0 + 0.01 < b < x1 - 0.01]
    n = len(widths)
    if len(inner) == n - 1:
        edges[1:n] = sorted(inner)
    else:
        for i in range(1, n):
            near = min(inner, key=lambda b: abs(b - edges[i]), default=None)
            room = 0.3 * min(edges[i] - edges[i - 1], edges[i + 1] - edges[i])
            if near is not None and abs(near - edges[i]) < room:
                edges[i] = near
    return [round(float(e), 4) for e in edges]


def part_spans(staves, counts):
    """파트마다 단에서의 세로 자리. counts[i] = i번째 파트의 오선 수. 그림에서 찾은 오선 수와 맞을 때만(쉬는 파트를 숨긴 단은 알 수 없음).
    TAB(다섯 줄이 아님)은 오선으로 안 세므로, 아래가 비어 있으면 그만큼 넉넉히 잡는다."""
    if sum(counts) != len(staves):
        return {}
    out, k = {}, 0
    for i, n in enumerate(counts):
        top, bottom = staves[k][0], staves[k + n - 1][1]
        k += n
        room = staves[k][0] - bottom if k < len(staves) else 0
        height = staves[k - 1][1] - staves[k - 1][0]
        if room > 4 * height:
            bottom += room - 1.5 * height
        out[str(i)] = [round(float(top), 4), round(float(bottom), 4)]
    return out


def group_rows(rows, wants, most):
    """그림에서 따로 잡힌 오선들을 MusicXML의 단 수만큼 묶는다. 보컬만 있는 단과 보컬+기타 단이 섞인 악보(쉬는 파트를 숨김)용.
    rows = [(쪽, [마디선 x])] 위에서부터, wants = [(쪽, 마디 수)] 단마다, most = 한 단의 오선 수 상한.
    같은 단의 오선은 마디선 x가 같다. 어긋남이 가장 적은 나눔의 [(처음, 끝+1)], 믿을 만하지 않으면 None."""
    def miss(a, b):
        """마디선이 적은 쪽(기둥을 마디선으로 잘못 센 것이 적은 쪽)의 선이 다른 쪽 선에서 얼마나 떨어졌는가(0 = 꼭 맞음, 1 = 없음).
        우연히 비슷한 마디선(쪽 너비의 0.3% 안쪽)도 있어 있고 없음만으로는 모자란다"""
        a, b = sorted((a, b), key=len)
        return sum(min([abs(x - y) / 0.004 for y in b] + [1.0]) for x in a) / len(a) if a else 1.0

    n, m = len(rows), len(wants)
    best = [[None] * (m + 1) for _ in range(n + 1)]
    best[0][0] = (0.0, None)
    for i in range(1, n + 1):
        for j in range(max(0, i - most), i):
            grp = rows[j:i]
            if any(r[0] != grp[0][0] for r in grp):
                continue
            off = [miss(a[1], b[1]) for a, b in zip(grp, grp[1:])]
            if any(o > 0.5 for o in off):
                continue
            few = min(len(r[1]) for r in grp)
            for k in range(1, m + 1):
                if best[j][k - 1] is None or wants[k - 1][0] != grp[0][0]:
                    continue
                cost = best[j][k - 1][0] + sum(off) + 0.1 * min(abs(few - 1 - wants[k - 1][1]), 3)
                if best[i][k] is None or cost < best[i][k][0]:
                    best[i][k] = (cost, j)
    if best[n][m] is None:
        return None
    out, i = [], n
    for k in range(m, 0, -1):
        j = best[i][k][1]
        out.append((j, i))
        i = j
    return out[::-1]


def build(result_path, page_paths, kept):
    """kept[i] = Audiveris i번째 페이지의 원본 페이지 번호."""
    root = ET.parse(result_path).getroot()
    part = root.find("part")
    counts = [int(p.findtext(".//attributes/staves") or 1) for p in root.findall("part")]
    if part is None:
        return {"systems": []}
    xml_sys = repeats.xml_systems(part)
    img = [(kept[i] if i < len(kept) else i, *rest) for i, p in enumerate(page_paths) for rest in page_systems(p)]
    pages, page = [], -1        # 마디마다 몇째 쪽인지
    for m in part.findall("measure"):
        pr = m.find("print")
        if pr is not None and pr.get("new-page") == "yes" or page < 0:
            page += 1
        pages.append(page)
    if len(img) > len(xml_sys):
        src = [kept[p] if p < len(kept) else p for p in range(page + 1)]
        spans = group_rows([(r[0], r[5]) for r in img], [(src[pages[ms[0][0]]], len(ms)) for ms in xml_sys], sum(counts))
        if spans:
            img = [(img[a][0], img[a][1], img[b - 1][2], img[a][3], img[a][4], min((img[i][5] for i in range(a, b)), key=len),
                    [st for i in range(a, b) for st in img[i][6]]) for a, b in spans]
    if len(img) != len(xml_sys):
        k = len(img) // len(xml_sys) if xml_sys and len(img) % len(xml_sys) == 0 else 0
        if k not in (2, 3):
            # 단 수가 안 맞으면 MusicXML의 페이지 나눔만 알려 준다
            out = []
            for ms in xml_sys:
                p = pages[ms[0][0]]
                out.append([int(kept[p] if p < len(kept) else p), -1, -1, ms[0][0], len(ms)])
            return {"systems": out}
        img = [(img[i][0], img[i][1], img[i + k - 1][2], *img[i][3:6],
                [st for j in range(i, i + k) for st in img[j][6]]) for i in range(0, len(img), k)]
    # 맨 아래 파트가 TAB 악기면 그 아래 TAB(그림에서 오선으로 안 잡힘)까지 담는다. 쉬는 파트를 숨긴 단은 빼고
    last_tab = root.findall("part")[-1].find(".//technical/string") is not None
    out = []
    for i, ((p, y0, y1, x0, x1, bars, staves), ms) in enumerate(zip(img, xml_sys)):
        spans = part_spans(staves, counts)
        if last_tab and spans:
            height = staves[-1][1] - staves[-1][0]
            below = img[i + 1][1] if i + 1 < len(img) and img[i + 1][0] == p else 1.0
            room = below - y1
            if room > 4 * height:
                y1 += min(room - 1.5 * height, 4.2 * height)
                spans[str(len(counts) - 1)][1] = round(float(y1), 4)
        out.append([int(p), round(float(y0), 4), round(float(y1), 4), ms[0][0], len(ms),
                    bar_edges(x0, x1, bars, [w for _, w in ms]), spans])
    return {"systems": out}
