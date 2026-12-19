import React, { useState } from "react";
import {
  ChevronUp,
  ChevronDown,
  Plus,
  Copy,
  Trash2,
  ArrowUp,
  ArrowDown,
  SlidersHorizontal,
} from "lucide-react";

interface PageStripProps {
  visible: boolean;
  currentPage: number;
  pageCount: number;
  onJumpToPage: (pageIndex: number) => void;
  onAddPage: () => void;
  onDuplicatePage: (pageIndex: number) => void;
  onDeletePage: (pageIndex: number) => void;
  onMovePage: (fromIndex: number, toIndex: number) => void;
}

export const PageStrip: React.FC<PageStripProps> = ({
  visible,
  currentPage,
  pageCount,
  onJumpToPage,
  onAddPage,
  onDuplicatePage,
  onDeletePage,
  onMovePage,
}) => {
  const [expanded, setExpanded] = useState(false);

  if (!visible) return null;

  return (
    <div className="en-page-strip" onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="en-icon-btn en-xs"
        disabled={currentPage <= 0}
        onClick={() => onJumpToPage(currentPage - 1)}
        title="Scroll to Previous Page"
        aria-label="Previous Page"
      >
        <ChevronUp size={14} />
      </button>

      <button
        type="button"
        className="en-page-badge-btn"
        onClick={() => setExpanded((v) => !v)}
        title="Toggle Page Controls"
      >
        Page {currentPage + 1} / {pageCount}
      </button>

      <button
        type="button"
        className="en-icon-btn en-xs"
        disabled={currentPage >= pageCount - 1}
        onClick={() => onJumpToPage(currentPage + 1)}
        title="Scroll to Next Page"
        aria-label="Next Page"
      >
        <ChevronDown size={14} />
      </button>

      <button
        type="button"
        className="en-icon-btn en-xs"
        onClick={onAddPage}
        title="+ Add Page"
        aria-label="Add Page"
      >
        <Plus size={14} />
      </button>

      <button
        type="button"
        className={`en-icon-btn en-xs ${expanded ? "is-active" : ""}`}
        onClick={() => setExpanded((v) => !v)}
        title="Page Reorder / Duplicate / Delete"
        aria-label="More Page Controls"
      >
        <SlidersHorizontal size={13} />
      </button>

      {expanded && (
        <>
          <div className="en-page-pills">
            {Array.from({ length: Math.min(pageCount, 8) }, (_, i) => (
              <button
                key={i}
                type="button"
                className={`en-page-dot-btn ${i === currentPage ? "is-active" : ""}`}
                onClick={() => onJumpToPage(i)}
              >
                {i + 1}
              </button>
            ))}
            {pageCount > 8 && <span className="en-page-more">…</span>}
          </div>
          <button
            type="button"
            className="en-icon-btn en-xs"
            disabled={currentPage <= 0}
            onClick={() => onMovePage(currentPage, currentPage - 1)}
            title="Move Page Up"
            aria-label="Move Page Up"
          >
            <ArrowUp size={13} />
          </button>
          <button
            type="button"
            className="en-icon-btn en-xs"
            disabled={currentPage >= pageCount - 1}
            onClick={() => onMovePage(currentPage, currentPage + 1)}
            title="Move Page Down"
            aria-label="Move Page Down"
          >
            <ArrowDown size={13} />
          </button>
          <button
            type="button"
            className="en-icon-btn en-xs"
            onClick={() => onDuplicatePage(currentPage)}
            title="Duplicate Current Page"
            aria-label="Duplicate Page"
          >
            <Copy size={13} />
          </button>
          <button
            type="button"
            className="en-icon-btn en-xs"
            disabled={pageCount <= 1}
            onClick={() => onDeletePage(currentPage)}
            title="Delete Current Page"
            aria-label="Delete Page"
          >
            <Trash2 size={13} />
          </button>
        </>
      )}
    </div>
  );
};
