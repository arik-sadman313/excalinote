import React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Copy,
  Trash2,
  ArrowUp,
  ArrowDown,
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
  if (!visible) return null;

  return (
    <div className="en-page-strip" onPointerDown={(e) => e.stopPropagation()}>
      <button
        className="en-icon-btn en-xs"
        disabled={currentPage <= 0}
        onClick={() => onJumpToPage(currentPage - 1)}
        title="Previous Page"
      >
        <ChevronLeft size={14} />
      </button>

      <span className="en-page-badge">
        Page {currentPage + 1} / {pageCount}
      </span>

      <button
        className="en-icon-btn en-xs"
        disabled={currentPage >= pageCount - 1}
        onClick={() => onJumpToPage(currentPage + 1)}
        title="Next Page"
      >
        <ChevronRight size={14} />
      </button>

      <div className="en-page-pills">
        {Array.from({ length: Math.min(pageCount, 8) }, (_, i) => (
          <button
            key={i}
            className={`en-page-dot-btn ${i === currentPage ? "is-active" : ""}`}
            onClick={() => onJumpToPage(i)}
          >
            {i + 1}
          </button>
        ))}
        {pageCount > 8 && <span className="en-page-more">…</span>}
      </div>

      <button
        className="en-icon-btn en-xs"
        onClick={onAddPage}
        title="+ Add Page"
      >
        <Plus size={14} />
      </button>
      <button
        className="en-icon-btn en-xs"
        disabled={currentPage <= 0}
        onClick={() => onMovePage(currentPage, currentPage - 1)}
        title="Move Page Up"
      >
        <ArrowUp size={13} />
      </button>
      <button
        className="en-icon-btn en-xs"
        disabled={currentPage >= pageCount - 1}
        onClick={() => onMovePage(currentPage, currentPage + 1)}
        title="Move Page Down"
      >
        <ArrowDown size={13} />
      </button>
      <button
        className="en-icon-btn en-xs"
        onClick={() => onDuplicatePage(currentPage)}
        title="Duplicate Current Page"
      >
        <Copy size={13} />
      </button>
      <button
        className="en-icon-btn en-xs"
        disabled={pageCount <= 1}
        onClick={() => onDeletePage(currentPage)}
        title="Delete Current Page"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
};
