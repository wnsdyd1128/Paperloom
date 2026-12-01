/**
 * 되돌릴 수 없는 일(지우기)을 하기 전에 묻는 확인 창. window.confirm 대신 쓴다.
 *
 * 움직임은 Motion Studies "Cookie Bite"(designbookmark.com/motion#db-cookie-bite)의 spring 값을 그대로 쓴다. 창은
 * fade(420/32)로 나타나며 soft(260/24)로 0.94배에서 커지고, 단추는 누르는 순간 0.92배로 눌렸다 pop(520/16)으로
 * 돌아온다. 원본의 쿠키·베어 문 자국·부스러기와 한 줄로 접히는 끝맺음은 DESIGN.md의 "은유를 쓰지 않는다"에 따라 뺐다.
 *
 * 열리면 취소에 초점을 둔다(무심코 Enter를 눌러도 지우지 않는다). Esc와 바깥 누르기는 취소이고, Tab은 두 단추
 * 사이만 돈다. 답하는 즉시 약속(Promise)을 풀고 창은 사라지는 움직임을 마친 뒤 걷으며, 초점은 연 단추로 돌려준다.
 */
import "./confirm-dialog.css";

import { type KeyboardEvent, useId, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";

import { Icon } from "./Icon";
import { clamp, reducedMotion, type Spring, spring, startLoop, step } from "./spring";

export type ConfirmOptions = Readonly<{
  title: string;
  /** 지울 대상의 이름(논문 제목 등). 제목 아래 따로 두어 긴 이름도 읽히게 한다 */
  subject?: string;
  /** 함께 사라지는 것과 되돌릴 수 없음을 알리는 글 */
  body?: string;
  confirmLabel: string;
}>;

const FADE = [420, 32] as const;
const SOFT = [260, 24] as const;
const POP = [520, 16] as const;
const PRESSED = 0.92;

/** 확인 창을 띄우고 답(지우기 true, 취소 false)을 돌려준다 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  return new Promise((resolve) => {
    const answer = (ok: boolean) => {
      opener?.focus();
      resolve(ok);
    };
    const gone = () => {
      root.unmount();
      host.remove();
    };
    root.render(<ConfirmDialog {...options} onAnswer={answer} onGone={gone} />);
  });
}

type Props = ConfirmOptions & Readonly<{ onAnswer: (ok: boolean) => void; onGone: () => void }>;

function ConfirmDialog({ title, subject, body, confirmLabel, onAnswer, onGone }: Props) {
  const id = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const actions = useRef<{ answer: (ok: boolean) => void; press: (button: 0 | 1) => void }>(null);

  useLayoutEffect(() => {
    const reduce = reducedMotion();
    const fade = spring(0, ...FADE, reduce);
    const scale = spring(reduce ? 1 : 0.94, ...SOFT, reduce);
    const presses = [spring(1, ...POP, reduce), spring(1, ...POP, reduce)];
    const springs: readonly Spring[] = [fade, scale, ...presses];
    fade.t = 1;
    scale.t = 1;
    let answered = false;
    let stopLoop: (() => void) | null = null;

    const render = () => {
      // 거의 멈추면 목표값에 딱 맞춘다(0.998배 같은 값이 남으면 글자가 흐려진다)
      const settled = springs.every((s) => Math.abs(s.x - s.t) < 1e-3 && Math.abs(s.v) < 1e-3);
      if (settled) for (const s of springs) Object.assign(s, { x: s.t, v: 0 });
      backdrop.current!.style.opacity = String(clamp(fade.x, 0, 1));
      dialog.current!.style.transform = `scale(${scale.x})`;
      cancel.current!.style.transform = `scale(${presses[0].x})`;
      confirm.current!.style.transform = `scale(${presses[1].x})`;
      if (answered && fade.x < 0.01) {
        stopLoop?.();
        onGone();
      } else if (settled) {
        stopLoop?.();
        stopLoop = null;
      }
    };
    const run = () => {
      stopLoop ??= startLoop((dt) => springs.forEach((s) => step(s, dt)), render);
    };

    actions.current = {
      answer(ok) {
        if (answered) return;
        answered = true;
        backdrop.current!.style.pointerEvents = "none"; // 사라지는 동안 뒤의 화면을 바로 누를 수 있게
        fade.t = 0;
        scale.t = reduce ? 1 : 0.96;
        run();
        onAnswer(ok);
      },
      press(button) {
        if (!reduce) presses[button].x = PRESSED;
        run();
      },
    };
    cancel.current!.focus();
    render();
    run();
    return () => stopLoop?.();
  }, [onAnswer, onGone]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      actions.current?.answer(false);
    } else if (event.key === "Tab") {
      event.preventDefault();
      (document.activeElement === cancel.current ? confirm : cancel).current!.focus();
    }
  };

  return (
    <div
      ref={backdrop}
      className="confirm-backdrop"
      onPointerDown={(event) => event.target === event.currentTarget && actions.current?.answer(false)}
    >
      <div
        ref={dialog}
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={[subject && `${id}-subject`, body && `${id}-body`].filter(Boolean).join(" ") || undefined}
        onKeyDown={onKeyDown}
      >
        <div className="confirm-top">
          <span className="confirm-icon" aria-hidden="true">
            <Icon name="trash" size={18} />
          </span>
          <div className="confirm-copy">
            <h2 id={`${id}-title`}>{title}</h2>
            {subject && (
              <p id={`${id}-subject`} className="confirm-subject">
                {subject}
              </p>
            )}
            {body && <p id={`${id}-body`}>{body}</p>}
          </div>
        </div>
        <div className="confirm-row">
          <button
            ref={cancel}
            type="button"
            className="btn btn-secondary"
            onPointerDown={() => actions.current?.press(0)}
            onClick={() => actions.current?.answer(false)}
          >
            취소
          </button>
          <button
            ref={confirm}
            type="button"
            className="btn btn-danger"
            onPointerDown={() => actions.current?.press(1)}
            onClick={() => actions.current?.answer(true)}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
