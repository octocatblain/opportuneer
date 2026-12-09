import { DECK_CSS, slideClass, slideInnerHtml, type DeckBrand, type DeckSlide } from "@/lib/pitch/deck-render";

/** The slide styles, once per page. */
export function DeckStyles() {
  return <style dangerouslySetInnerHTML={{ __html: DECK_CSS }} />;
}

/**
 * One slide, rendered by the same function as the PDF and the presenter. Every text value is HTML-escaped by
 * slideInnerHtml, so slide content can never inject markup.
 */
export function SlidePreview({ slide, brand, index, total, className = "" }: { slide: DeckSlide; brand: DeckBrand; index: number; total: number; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-md shadow-[var(--shadow-card)] ring-1 ring-rule ${className}`}>
      <div className={slideClass(slide)} dangerouslySetInnerHTML={{ __html: slideInnerHtml(slide, brand, index, total) }} />
    </div>
  );
}
