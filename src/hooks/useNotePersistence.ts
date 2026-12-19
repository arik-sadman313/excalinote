import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcaliNoteDocument } from "../core/fileFormat";
import {
  SceneStore,
  type SaveStatus,
  type SceneSnapshot,
} from "../core/sceneStore";
import type { LiveDocumentSnapshot } from "../views/ExcaliNoteView";

export interface UseNotePersistenceOptions {
  initialDoc: ExcaliNoteDocument;
  apiRef: React.MutableRefObject<ExcalidrawImperativeAPI | null>;
  onSaveDocument: (
    snapshot: SceneSnapshot,
    docMeta: ExcaliNoteDocument["metadata"],
    pageConfig: ExcaliNoteDocument["pageConfig"]
  ) => Promise<void>;
  onRegisterFlush: (fn: () => Promise<void>) => void;
  onRegisterLiveSnapshot?: (getter: (() => LiveDocumentSnapshot | null) | null) => void;
  onShowErrorToast?: (message: string) => void;
}

export function useNotePersistence({
  initialDoc,
  apiRef,
  onSaveDocument,
  onRegisterFlush,
  onRegisterLiveSnapshot,
  onShowErrorToast,
}: UseNotePersistenceOptions) {
  const [docMeta, setDocMeta] = useState<ExcaliNoteDocument["metadata"]>(
    initialDoc.metadata
  );
  const [pageConfig, setPageConfig] = useState<ExcaliNoteDocument["pageConfig"]>(
    initialDoc.pageConfig
  );
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [lastSaveError, setLastSaveError] = useState<string | null>(null);

  const docMetaRef = useRef(docMeta);
  docMetaRef.current = docMeta;
  const pageConfigRef = useRef(pageConfig);
  pageConfigRef.current = pageConfig;
  const saveStatusRef = useRef(saveStatus);
  saveStatusRef.current = saveStatus;

  const onSaveDocumentRef = useRef(onSaveDocument);
  onSaveDocumentRef.current = onSaveDocument;
  const onShowErrorToastRef = useRef(onShowErrorToast);
  onShowErrorToastRef.current = onShowErrorToast;

  const sceneStore = useMemo(
    () =>
      new SceneStore(
        async (snapshot) => {
          await onSaveDocumentRef.current(
            snapshot,
            docMetaRef.current,
            pageConfigRef.current
          );
        },
        (status) => {
          setSaveStatus(status);
          if (status === "saved") {
            setLastSaveError(null);
          }
        },
        1200,
        (err) => {
          const errorMsg = err instanceof Error ? err.message : String(err);
          setLastSaveError(errorMsg || "Save failed");
          if (errorMsg) {
            onShowErrorToastRef.current?.(`Save failed: ${errorMsg}`);
          }
        }
      ),
    []
  );

  useEffect(() => {
    onRegisterFlush(async () => {
      await sceneStore.flush();
    });
  }, [onRegisterFlush, sceneStore]);

  useEffect(() => {
    if (!onRegisterLiveSnapshot) return;
    onRegisterLiveSnapshot(() => {
      const api = apiRef.current;
      if (!api) return null;
      return {
        snapshot: {
          elements: api.getSceneElementsIncludingDeleted(),
          appState: api.getAppState(),
          files: api.getFiles(),
        },
        docMeta: docMetaRef.current,
        pageConfig: pageConfigRef.current,
      };
    });
    return () => {
      onRegisterLiveSnapshot(null);
    };
  }, [apiRef, onRegisterLiveSnapshot]);

  useEffect(() => {
    return () => {
      sceneStore.dispose();
    };
  }, [sceneStore]);

  const markCleanBaseline = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    sceneStore.markCleanBaseline(
      api.getSceneElementsIncludingDeleted(),
      api.getFiles()
    );
  }, [apiRef, sceneStore]);

  const flushNow = useCallback(async () => {
    await sceneStore.flush();
  }, [sceneStore]);

  return {
    docMeta,
    setDocMeta,
    docMetaRef,
    pageConfig,
    setPageConfig,
    pageConfigRef,
    saveStatus,
    saveStatusRef,
    lastSaveError,
    sceneStore,
    markCleanBaseline,
    flushNow,
  };
}
