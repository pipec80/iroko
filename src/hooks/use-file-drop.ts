import { useState } from 'react';
import type { DragEvent, RefObject } from 'react';

/**
 * Lets a container accept dropped files by handing them to an existing file input.
 * The input's own `onChange` keeps doing validation and preview, and the form
 * submits the dropped file exactly as if it had been picked with the dialog.
 */
export function useFileDrop(inputRef: RefObject<HTMLInputElement | null>) {
  const [isDragging, setIsDragging] = useState(false);

  function onDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setIsDragging(true);
  }

  function onDragLeave(event: DragEvent<HTMLElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDragging(false);
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setIsDragging(false);
    const input = inputRef.current;
    const { files } = event.dataTransfer;
    if (!input || files.length === 0) return;
    input.files = files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  return { isDragging, dropProps: { onDragOver, onDragLeave, onDrop } };
}
