import Markdown, { type Components } from "react-markdown";
import { t } from "../../../i18n/index.js";
import { safeUrlTransform } from "./skill-md.js";

const markdownComponents: Components = {
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h4>{children}</h4>,
  h3: ({ children }) => <h5>{children}</h5>,
  h4: ({ children }) => <h6>{children}</h6>,
  h5: ({ children }) => <h6>{children}</h6>,
  h6: ({ children }) => <h6>{children}</h6>,
  a: ({ href, title, children }) => {
    const safeHref = href ? safeUrlTransform(href) : "";
    if (!safeHref) {
      return <span className="skill-detail-neutralized-link">{children}</span>;
    }
    const isExternal =
      safeHref.startsWith("http://") || safeHref.startsWith("https://");
    return (
      <a
        className="text-link"
        href={safeHref}
        title={title}
        target={isExternal ? "_blank" : undefined}
        rel="noopener noreferrer"
      >
        {children}
      </a>
    );
  },
  img: ({ src, alt, title }) => {
    const safeSrc = src ? safeUrlTransform(src) : "";
    if (!safeSrc) {
      return null;
    }
    return <img src={safeSrc} alt={alt ?? ""} title={title} loading="lazy" />;
  },
};

export interface SkillMarkdownProps {
  body: string;
}

export function SkillMarkdown({ body }: SkillMarkdownProps) {
  if (body.trim().length === 0) {
    return (
      <p className="skill-detail-muted">{t("skillDetailMarkdownEmpty")}</p>
    );
  }

  return (
    <div className="skill-detail-markdown">
      <Markdown
        skipHtml
        urlTransform={safeUrlTransform}
        components={markdownComponents}
      >
        {body}
      </Markdown>
    </div>
  );
}
