"use client";

import { useId, useState } from "react";
import type { FaqItem } from "@/lib/types";
import styles from "./PostFaq.module.css";

export function PostFaq({ items }: { items: FaqItem[] }) {
  const uid = useId();
  const [active, setActive] = useState<number | null>(0);

  if (!items.length) return null;

  return (
    <section className={styles.section} aria-labelledby={uid + "-title"}>
      <h2 id={uid + "-title"} className={styles.heading}>Frequently Asked Questions</h2>
      <div className={styles.list}>
        {items.map((item, index) => {
          const open = active === index;
          const trigger = uid + "-question-" + index;
          const panel = uid + "-answer-" + index;
          return (
            <div key={index} className={styles.item}>
              <h3 className={styles.questionHeading}>
                <button
                  type="button"
                  id={trigger}
                  className={styles.question}
                  aria-expanded={open}
                  aria-controls={panel}
                  onClick={() => setActive((previous) => previous === index ? null : index)}
                >
                  <span>{item.question}</span>
                  <svg className={styles.chevron} width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </h3>
              <div
                id={panel}
                role="region"
                aria-labelledby={trigger}
                className={styles.panel}
                data-open={open}
                inert={!open}
              >
                <div className={styles.panelInner}>
                  <p className={styles.answer}>{item.answer}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

