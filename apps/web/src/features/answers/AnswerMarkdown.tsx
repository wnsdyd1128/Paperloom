import "katex/dist/katex.min.css";

import Markdown, { type Components, defaultUrlTransform } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { type Artifact, ARTIFACT_LANGUAGE, fencedArtifact, parseArtifact } from "../artifacts/artifact";
import { ArtifactCard } from "../artifacts/ArtifactCard";
import { FIGURE_SCHEME, type FigureImages } from "../artifacts/paperFigures";
import { citeTarget, isLegacyAnswer, OLD_CITE_PREFIX, PAGE_PREFIX, remarkCitations, remarkInlineMathTags, remarkOutsideEvidence } from "./citations";
import { rehypeStreamWords } from "./streamWords";

type Props = Readonly<{
  markdown: string;
  /** 근거 번호(와 문단 ¶)를 누를 수 있는지. 그 번호가 packet에 없으면 false(누를 수 없게 보인다) */
  canCite: (number: number, paragraph: number | null) => boolean;
  onCite: (number: number, paragraph: number | null) => void;
  /** 쪽 표기(p.19·19쪽)를 눌렀을 때. 없으면 쪽 표기는 글자로만 보인다. pageNumber는 1부터다. */
  onPage?: (pageNumber: number) => void;
  /** 아티팩트 자리를 눌렀을 때(본문 위 창에서 연다). 없으면 아티팩트는 보통 코드 블록으로 보인다. */
  onOpenArtifact?: (artifact: Artifact) => void;
  /** 답을 만드는 중: 아티팩트는 자리만 보이고 열지 않는다 */
  streaming?: boolean;
  /** 문서 아티팩트의 논문 그림(paperloom-figure:N → 그림). 없으면 그 그림도 대체 글로 보인다 */
  figures?: FigureImages;
}>;

/**
 * AI 답변 Markdown을 그린다 (표·목록·코드·수식 $…$). 모델이 쓴 글이므로 안전하게만 그린다:
 * HTML은 해석하지 않고 글자로 보이며(react-markdown 기본), javascript: 같은 링크는 지워지고(기본 urlTransform),
 * 이미지는 외부 주소를 불러오지 않도록 대체 글로만 보인다(문서 아티팩트의 논문 그림 참조는 figures가 준 그림으로 보인다,
 * artifacts/paperFigures.ts). 근거 표기 [근거 n]·쪽 표기는 원문 위치로 가는 단추가 되고,
 * "> [근거 밖]" 인용문은 "근거 밖 · 일반 지식" 칸으로 따로 보인다. 논문의 참고문헌 번호 [12]는 글자 그대로다.
 * ```artifact 블록과 그대로 열 수 있는 html·svg·mermaid 블록(features/artifacts, fencedArtifact)은 아티팩트 자리가 된다.
 * 그 안의 HTML·스크립트는 여기서 실행하지 않는다.
 */
export function AnswerMarkdown({ markdown, canCite, onCite, onPage, onOpenArtifact, streaming = false, figures }: Props) {
  const components: Components = {
    pre: ({ node, ...props }) => {
      const code = node?.children[0];
      if ((onOpenArtifact || streaming) && code?.type === "element" && code.tagName === "code") {
        const classes = Array.isArray(code.properties.className) ? code.properties.className : [];
        const language = classes.map(String).find((name) => name.startsWith("language-"))?.slice("language-".length);
        const text = code.children.map((child) => (child.type === "text" ? child.value : "")).join("");
        const artifact =
          language === ARTIFACT_LANGUAGE
            ? parseArtifact((code.data as { meta?: string | null } | undefined)?.meta, text)
            : language
              ? fencedArtifact(language, text)
              : null;
        if (artifact) return <ArtifactCard artifact={artifact} onOpen={streaming ? null : (onOpenArtifact ?? null)} />;
      }
      return <pre {...props} />;
    },
    a: ({ href, children }) => {
      // 근거 표기 전에 저장한 답의 [n]: 저장할 때 근거로 읽은 번호만 단추로, 나머지는 글자 그대로 둔다.
      if (href?.startsWith(OLD_CITE_PREFIX)) {
        const number = Number(href.slice(OLD_CITE_PREFIX.length));
        return canCite(number, null) ? (
          <button type="button" className="cite-chip" onClick={() => onCite(number, null)} title="원문 위치 보기">
            근거 {number}
          </button>
        ) : (
          <>{children}</>
        );
      }
      const target = href ? citeTarget(href) : null;
      if (target) {
        const { number, paragraph } = target;
        return canCite(number, paragraph) ? (
          <button type="button" className="cite-chip" onClick={() => onCite(number, paragraph)} title="원문 위치 보기">
            {children}
          </button>
        ) : (
          <span className="cite-chip is-missing" title="문맥에 없는 근거 번호">
            {children}
          </span>
        );
      }
      if (href?.startsWith(PAGE_PREFIX)) {
        const pageNumber = Number(href.slice(PAGE_PREFIX.length));
        return onPage ? (
          <button type="button" className="cite-chip is-page" onClick={() => onPage(pageNumber)} title={`${pageNumber}쪽으로 가기`}>
            {children}
          </button>
        ) : (
          <>{children}</>
        );
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      );
    },
    blockquote: ({ className, children }) =>
      className?.includes("outside-evidence") ? (
        <aside className="outside-evidence" aria-label="근거 밖 내용">
          <span className="outside-evidence-label">근거 밖 · 일반 지식</span>
          {children}
        </aside>
      ) : (
        <blockquote>{children}</blockquote>
      ),
    img: ({ src, alt }) => {
      const figure = typeof src === "string" ? figures?.get(src) : undefined;
      return figure ? <img className="markdown-figure" src={figure} alt={alt ?? ""} /> : <span className="muted">[그림: {alt || "설명 없음"}]</span>;
    },
  };
  return (
    <div className="markdown">
      <Markdown
        // 물결표 하나(3~6개, 10.6~14.4초)는 한국어의 범위 표기라 취소선으로 읽지 않는다. 취소선은 ~~두 개~~만
        remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath, remarkInlineMathTags, remarkOutsideEvidence, [remarkCitations, { legacy: isLegacyAnswer(markdown) }]]}
        // 만드는 중에는 낱말마다 감싸 하나씩 나타나게 한다(수식을 그린 뒤라 KaTeX 글은 건드리지 않는다)
        rehypePlugins={streaming ? [rehypeKatex, rehypeStreamWords] : [rehypeKatex]}
        components={components}
        // 그림 참조는 기본 규칙이 모르는 주소라 지워지므로 이미지 주소일 때만 남긴다(img가 figures로 바꾼다)
        urlTransform={(url, key) => (key === "src" && url.startsWith(FIGURE_SCHEME) ? url : defaultUrlTransform(url))}
      >
        {markdown}
      </Markdown>
    </div>
  );
}
