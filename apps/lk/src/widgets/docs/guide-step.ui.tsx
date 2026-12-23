import { Children, isValidElement, type ReactNode } from "react";
import { DocImage } from "./doc-image.ui";

export function GuideImage({ name, alt, caption }: { name: string; alt: string; caption: string }) {
  return <DocImage src={`/docs/img/testing/${name}.png`} alt={alt} caption={caption} />;
}

export function GuideStep({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  const content = Children.toArray(children);
  const images = content.filter((child) => isValidElement(child) && (child.type === GuideImage || child.type === DocImage));
  const text = content.filter((child) => !isValidElement(child) || (child.type !== GuideImage && child.type !== DocImage));
  return (
    <section className="testing-guide-step">
      <div className="testing-guide-step-text">
        <header className="testing-guide-step-header">
          <span className="testing-guide-number" aria-hidden="true">
            {number}
          </span>
          <h3>{title}</h3>
        </header>
        <div className="testing-guide-copy">{text}</div>
      </div>
      {images.length > 0 && <div className="testing-guide-images">{images}</div>}
    </section>
  );
}
