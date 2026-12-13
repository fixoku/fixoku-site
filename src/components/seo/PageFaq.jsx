import { getPageFaqs } from "../../data/seoFaqs.js";

// Visible question-and-answer block. The same texts are published as FAQPage
// structured data (src/utils/seoSchemas.js), so they must stay visible here.
export default function PageFaq({ path, title = "Sık Sorulan Sorular" }) {
  const faqs = getPageFaqs(path);
  if (!faqs.length) return null;

  return (
    <section className="content-section page-faq" id="sik-sorulan-sorular" aria-labelledby="sik-sorulan-sorular-baslik">
      <h2 id="sik-sorulan-sorular-baslik">{title}</h2>
      <div className="page-faq-list">
        {faqs.map((item) => (
          <details className="page-faq-item" key={item.q}>
            <summary><h3>{item.q}</h3></summary>
            <p>{item.a}</p>
            {item.list?.length > 0 && <ul>{item.list.map((line) => <li key={line}>{line}</li>)}</ul>}
          </details>
        ))}
      </div>
    </section>
  );
}
