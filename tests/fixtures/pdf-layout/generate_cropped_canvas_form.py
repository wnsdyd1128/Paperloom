"""BBox가 큰 캔버스를 잘라 보이는 Form XObject fixture 생성기 (2026-11-29 사용자 논문 RT-1 6쪽). 표준 라이브러리만 쓴다.

cropped-canvas-form.pdf : 한 쪽. 슬라이드 도구로 만든 세로로 긴 캔버스(720×1440)째 넣은 그림이다. Form 내용은 캔버스 전체를
  `re W n`으로 자른 뒤 그리고, Form의 /BBox가 그 가운데 그림 부분만 보이게 자른다. 캔버스 잘라내기가 BBox보다 커서 pdfium은
  두 잘라내기 경로를 모두 남긴다(앞 경로가 새 경로를 품을 때만 앞 경로를 버린다).
  보이는 그림(DRAWING, 쪽 좌표)은 획 사각형과 그 안 글자 "Encoder", BBox 아래 가장자리에서 잘리는 세로선이다. 그림 아래 캡션과
  본문 문단(여러 줄)이 있고, 그 자리에 BBox가 잘라 보이지 않는 캔버스 아래쪽이 겹친다: 캔버스 너비 채움 사각형, 글자 "HIDDEN",
  제 잘라내기(BBox와 겹치지 않는다) 밖에 놓인 글자 "GHOST".
실행: python tests/fixtures/pdf-layout/generate_cropped_canvas_form.py
"""

from pathlib import Path

HERE = Path(__file__).resolve().parent
PAGE = [0, 0, 612, 792]
SCALE, SHIFT_X, SHIFT_Y = 0.475, 118.75, 35  # Form 행렬: BBox 왼쪽 아래 (150, 600)이 쪽 (190, 320)에 온다
BBOX = [150, 600, 650, 1400]  # Form 좌표


def on_page(x: float, y: float) -> tuple[float, float]:
    return SHIFT_X + SCALE * x, SHIFT_Y + SCALE * y


# 쪽 좌표 left, bottom, right, top: 획 사각형(Form 200..600 × 700..1300)과 BBox 아래 가장자리(Form y 600)까지 보이는 세로선
DRAWING = [*on_page(200, 600), *on_page(600, 1300)]
BODY = [
    "These tokens are concatenated with the tokens of the other images",
    "in the history and passed to a decoder-only sequence model, which",
    "predicts one discrete token for each dimension of the action space.",
    "Each dimension is split into uniform bins within its bounds, so the",
    "model outputs a categorical distribution over the bins per step.",
]
CAPTION = "Figure 3: The architecture diagram of a policy model."


def text(x: float, y: float, value: str, size: float = 10) -> str:
    return f"BT /F1 {size} Tf {x} {y} Td ({value}) Tj ET\n"


CONTENT = (
    f"q {SCALE} 0 0 {SCALE} {SHIFT_X} {SHIFT_Y} cm /Fm1 Do Q\n"
    + text(130, 280, CAPTION, 9)
    + "".join(text(130, 250 - 12 * index, line) for index, line in enumerate(BODY))
)
# Form 좌표. 캔버스 전체 잘라내기 뒤: 보이는 그림, BBox 아래로 나가 잘리는 세로선, 캔버스 아래쪽(보이지 않는다)의 채움·글자,
# 제 잘라내기(100..400 × 450..550) 밖 BBox 아래 틈(Form y 550..600)에 놓인 글자
FORM = (
    "0 0 720 1440 re W n\n"
    "0 0 1 RG 2 w 200 700 400 600 re S 400 300 m 400 1000 l S\n"
    "0 g BT /F1 30 Tf 260 1000 Td (Encoder) Tj ET\n"
    "0.2 0.6 0.2 rg 0 0 720 500 re f\n"
    "0 g BT /F1 40 Tf 250 250 Td (HIDDEN) Tj ET\n"
    "q 100 450 300 100 re W n BT /F1 30 Tf 160 560 Td (GHOST) Tj ET Q\n"
)


def build_pdf() -> bytes:
    content, form = CONTENT.encode(), FORM.encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Type /Page /Parent 2 0 R /MediaBox {PAGE} /Contents 5 0 R".replace(",", "").encode()
        + b" /Resources << /Font << /F1 3 0 R >> /XObject << /Fm1 6 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(content) + content + b"endstream",
        f"<< /Type /XObject /Subtype /Form /BBox {BBOX} /Resources << /Font << /F1 3 0 R >> >>".replace(",", "").encode()
        + b" /Length %d >>\nstream\n" % len(form) + form + b"endstream",
        b"<< /Title (Paperloom cropped canvas form fixture \\(synthetic\\)) >>",
    ]
    out = bytearray(b"%PDF-1.7\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref_at = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R /Info 7 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref_at)
    return bytes(out)


if __name__ == "__main__":
    (HERE / "cropped-canvas-form.pdf").write_bytes(build_pdf())
    print("wrote cropped-canvas-form.pdf")
