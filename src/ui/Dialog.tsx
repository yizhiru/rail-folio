import { useRef, useEffect, type ReactNode } from "react";
export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="stack">
        <header className="toolbar">
          <strong>{title}</strong>
          <button className="link push" onClick={close}>
            关闭
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
