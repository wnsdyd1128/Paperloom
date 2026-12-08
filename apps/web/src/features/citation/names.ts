/**
 * 저자 이름 나누기 (인용 내보내기). 논문 정보의 저자는 한 사람에 한 줄인 글이다("Ada Lovelace", 서지 조회는 이름 성 차례).
 * 쉼표가 있으면 "성, 이름"으로 읽고(BibTeX와 같다), 없으면 마지막 낱말을 성으로 보되 그 앞의 소문자 이음말(van, de 등)은 성에
 * 붙인다. 한 낱말("박준용", 단체 이름 등)은 모두 성이다. 두 낱말 넘는 성("García Márquez")은 "성, 이름"으로 적어야 맞는다.
 */

export type Name = Readonly<{ given: string; family: string }>;

const PARTICLES = new Set(["van", "von", "der", "den", "de", "del", "della", "di", "da", "du", "dos", "das", "la", "le", "ten", "ter"]);

export function parseName(name: string): Name {
  const text = name.trim().replace(/\s+/g, " ");
  const comma = text.indexOf(",");
  if (comma >= 0) return { family: text.slice(0, comma).trim(), given: text.slice(comma + 1).trim() };
  const words = text.split(" ");
  if (words.length === 1) return { given: "", family: text };
  let start = words.length - 1;
  while (start > 1 && PARTICLES.has(words[start - 1])) start -= 1;
  return { given: words.slice(0, start).join(" "), family: words.slice(start).join(" ") };
}

/** 이름의 머리글자: "Ada" → "A.", "Jun-Yong" → "J.-Y.", "J. R. R." → "J. R. R." */
export function initials(given: string): string {
  return given
    .split(" ")
    .map((word) =>
      word
        .split("-")
        .map((part) => {
          const letter = Array.from(part).find((char) => /\p{L}/u.test(char));
          return letter ? `${letter.toUpperCase()}.` : "";
        })
        .filter(Boolean)
        .join("-"),
    )
    .filter(Boolean)
    .join(" ");
}

/** "이름 성" 차례(ACM): "Lovelace, Ada" → "Ada Lovelace" */
export function fullName(name: Name): string {
  return [name.given, name.family].filter(Boolean).join(" ");
}
