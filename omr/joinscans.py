"""여러 파일(쪽마다 따로 찍은 사진, 나뉜 PDF)을 순서대로 한 PDF로 묶는다. 한 곡을 한 번에 인식하고, 원본 보기도 한 파일로 하려고."""
import os

PAGE_WIDTH = 595  # A4 가로(pt). 사진은 해상도 표시가 제각각이라 폭을 A4로 통일한다 (인식은 그림의 원래 픽셀로 함)


def _image_bytes(path):
    """그림 파일 내용과 (가로, 세로). 휴대폰 사진의 '돌려서 보기' 표시(EXIF)는 실제로 돌려 둔다."""
    import cv2
    import numpy as np

    with open(path, "rb") as f:
        data = f.read()
    raw = np.frombuffer(data, np.uint8)
    img = cv2.imdecode(raw, cv2.IMREAD_COLOR)  # 이때 EXIF대로 돌아간다
    if img is None:
        raise ValueError(f"그림을 읽을 수 없습니다: {os.path.basename(path)}")
    if np.array_equal(img, cv2.imdecode(raw, cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION)):
        return data, img.shape[1], img.shape[0]
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 95])
    if not ok:
        raise ValueError(f"그림을 바꿀 수 없습니다: {os.path.basename(path)}")
    return buf.tobytes(), img.shape[1], img.shape[0]


def join_scans(paths):
    """paths 순서대로 이은 PDF 내용(bytes). PDF의 글자·선은 그대로 남아 벡터 PDF 읽기도 된다."""
    import pymupdf

    with pymupdf.open() as out:
        for path in paths:
            if path.lower().endswith(".pdf"):
                with pymupdf.open(path) as doc:
                    if doc.needs_pass:
                        raise ValueError(f"암호가 걸린 PDF입니다: {os.path.basename(path)}")
                    out.insert_pdf(doc)
            else:
                data, w, h = _image_bytes(path)
                page = out.new_page(width=PAGE_WIDTH, height=PAGE_WIDTH * h / w)
                page.insert_image(page.rect, stream=data)
        return out.tobytes(garbage=3, deflate=True)
