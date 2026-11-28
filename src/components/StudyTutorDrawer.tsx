import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  KeyRound,
  Loader2,
  MessageSquare,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { askStudyTutorWithGroq, buildTutorContextSummary } from '../evaluation';
import { useAppState } from '../persistence/AppStateContext';
import {
  CurriculumBlock,
  CurriculumSubBlock,
  LearningMethodology,
  SubBlockLessonContent,
  TutorMessage,
  TutorScope,
} from '../types';
import { cn } from '../utilities';
import { MarkdownView } from './MarkdownView';

interface StudyTutorDrawerProps {
  block: CurriculumBlock;
  subBlock: CurriculumSubBlock;
  activeMode: LearningMethodology;
  lessonContent?: SubBlockLessonContent | null;
  lessonContainerRef: React.RefObject<HTMLDivElement | null>;
}

interface SelectionPopoverState {
  text: string;
  top: number;
  left: number;
}

function makeTutorMsgId(role: 'user' | 'assistant'): string {
  return `tutor-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function isEditableElement(node: Node | null): boolean {
  if (!node) return false;
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  if (!el) return false;
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"]'));
}

export function StudyTutorDrawer({
  block,
  subBlock,
  activeMode,
  lessonContent,
  lessonContainerRef,
}: StudyTutorDrawerProps) {
  const {
    state,
    navigateTo,
    appendTutorMessages,
    clearTutorChat,
  } = useAppState();

  const [isOpen, setIsOpen] = useState(false);
  const [scope, setScope] = useState<TutorScope>('subblock');
  const [draft, setDraft] = useState('');
  const [focusedExcerpt, setFocusedExcerpt] = useState<string | null>(null);
  const [selectionPopover, setSelectionPopover] =
    useState<SelectionPopoverState | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorNeedsSettings, setErrorNeedsSettings] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const messages = state.progress.tutorChats[subBlock.id] ?? [];
  const hasApiKey = state.settings.groqApiKey.trim().length > 0;

  const contextSummary = useMemo(
    () =>
      buildTutorContextSummary({
        block,
        subBlock,
        activeMode,
        lessonContent,
        scope,
      }),
    [block, subBlock, activeMode, lessonContent, scope]
  );

  const starterPrompts = useMemo(() => {
    const thirdPrompt =
      activeMode === 'recipe'
        ? 'Give me a hint on the practical exercise'
        : activeMode === 'syntax'
        ? 'Walk me through the syntax step by step'
        : 'Give me a hint on the knowledge check';

    const secondPrompt =
      scope === 'block'
        ? `How does ${subBlock.id} fit into Block ${block.order}?`
        : 'What problem is this concept solving?';

    return [
      `Explain ${subBlock.id} in simple words`,
      secondPrompt,
      thirdPrompt,
    ];
  }, [activeMode, block.order, scope, subBlock.id]);

  const readValidLessonSelection = useCallback((): SelectionPopoverState | null => {
    if (isOpen || typeof window === 'undefined') return null;
    const container = lessonContainerRef.current;
    if (!container) return null;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;

    const rawText = sel.toString().trim();
    if (rawText.length < 3) return null;

    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) return null;
    if (isEditableElement(range.commonAncestorContainer)) return null;

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;

    const buttonWidth = 172;
    const preferredTop =
      rect.top > 56 ? rect.top - 44 : Math.min(window.innerHeight - 60, rect.bottom + 8);
    const clampedLeft = Math.min(
      Math.max(12, rect.left + rect.width / 2 - buttonWidth / 2),
      window.innerWidth - buttonWidth - 12
    );

    return {
      text: rawText.slice(0, 1200),
      top: Math.max(12, preferredTop),
      left: clampedLeft,
    };
  }, [isOpen, lessonContainerRef]);

  // Listen for text highlights inside the lesson container
  useEffect(() => {
    let timerId: number | null = null;

    const syncSelection = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        setSelectionPopover(readValidLessonSelection());
      }, 20);
    };

    const handleScroll = () => {
      setSelectionPopover((prev) => (prev ? readValidLessonSelection() : null));
    };

    document.addEventListener('mouseup', syncSelection);
    document.addEventListener('keyup', syncSelection);
    document.addEventListener('touchend', syncSelection);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('mouseup', syncSelection);
      document.removeEventListener('keyup', syncSelection);
      document.removeEventListener('touchend', syncSelection);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [readValidLessonSelection]);

  // Cancel any pending request and reset transient state if sub-block changes
  useEffect(() => {
    setErrorMsg(null);
    setErrorNeedsSettings(false);
    setIsSending(false);
    setFocusedExcerpt(null);
    setSelectionPopover(null);
    return () => {
      abortRef.current?.abort();
    };
  }, [subBlock.id]);

  // Close drawer with Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Scroll to newest message when drawer opens or chat updates
  useEffect(() => {
    if (!isOpen) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [isOpen, messages.length, isSending]);

  // Focus composer when opened with API key ready
  useEffect(() => {
    if (isOpen && hasApiKey) {
      const timer = window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [isOpen, hasApiKey]);

  const openTutorWithOptionalSelection = () => {
    const activeSel = selectionPopover ?? readValidLessonSelection();
    if (activeSel) {
      setFocusedExcerpt(activeSel.text);
      window.getSelection()?.removeAllRanges();
    }
    setSelectionPopover(null);
    setIsOpen(true);
  };

  const sendQuestion = async (
    rawQuestion: string,
    overrideExcerpt?: string | null
  ) => {
    const question = rawQuestion.trim();
    if (!question || isSending) return;

    const activeExcerpt =
      overrideExcerpt !== undefined ? overrideExcerpt : focusedExcerpt;

    setErrorMsg(null);
    setErrorNeedsSettings(false);
    setIsSending(true);
    setDraft('');

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const outcome = await askStudyTutorWithGroq({
      apiKey: state.settings.groqApiKey,
      model: state.settings.groqModel,
      contextSummary,
      history: messages,
      userQuestion: question,
      focusedExcerpt: activeExcerpt ?? undefined,
      signal: controller.signal,
    });

    if (controller.signal.aborted) {
      setIsSending(false);
      return;
    }

    if (!outcome.ok) {
      setIsSending(false);
      setDraft(question);
      if (outcome.code !== 'aborted') {
        setErrorMsg(outcome.error);
        setErrorNeedsSettings(
          outcome.code === 'missing_key' || outcome.code === 'invalid_key'
        );
      }
      return;
    }

    const nowIso = new Date().toISOString();
    const userMsg: TutorMessage = {
      id: makeTutorMsgId('user'),
      role: 'user',
      content: question,
      scope,
      ...(activeExcerpt ? { focusedExcerpt: activeExcerpt } : {}),
      createdAt: nowIso,
    };
    const assistantMsg: TutorMessage = {
      id: makeTutorMsgId('assistant'),
      role: 'assistant',
      content: outcome.reply,
      scope,
      createdAt: new Date().toISOString(),
    };

    appendTutorMessages(subBlock.id, [userMsg, assistantMsg]);
    setFocusedExcerpt(null);
    setIsSending(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(draft);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendQuestion(draft);
    }
  };

  const handleClearChat = () => {
    abortRef.current?.abort();
    setIsSending(false);
    setErrorMsg(null);
    setFocusedExcerpt(null);
    clearTutorChat(subBlock.id);
  };

  return (
    <>
      {/* Floating Highlight-to-Ask Action near Selected Lesson Text */}
      {selectionPopover && !isOpen ? (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={openTutorWithOptionalSelection}
          style={{
            top: `${selectionPopover.top}px`,
            left: `${selectionPopover.left}px`,
          }}
          className="fixed z-30 inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-xs font-medium shadow-lg border border-slate-700/60 dark:border-blue-400/40 whitespace-nowrap cursor-pointer"
        >
          <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Ask about selection</span>
        </button>
      ) : null}

      {/* Compact Floating Circle Trigger Button */}
      <button
        type="button"
        onClick={openTutorWithOptionalSelection}
        title={`Ask Study Tutor (${subBlock.id})`}
        aria-label={`Open Study Tutor for ${subBlock.id} ${subBlock.title}`}
        className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-30 inline-flex items-center justify-center w-12 h-12 rounded-full bg-blue-600 hover:bg-blue-500 text-white shadow-lg transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0B0E14]"
      >
        <MessageSquare className="w-5 h-5" aria-hidden="true" />
      </button>

      {/* Slide-over Backdrop & Drawer */}
      <div
        aria-hidden={!isOpen}
        className={cn(
          'fixed inset-0 z-40 flex justify-end transition-opacity duration-200 motion-reduce:transition-none',
          isOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        )}
      >
        {/* Backdrop */}
        <div
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
        />

        {/* Slide-over Panel */}
        <section
          role="dialog"
          aria-modal="true"
          aria-label="Study Tutor"
          className={cn(
            'relative z-10 w-full max-w-md h-full flex flex-col bg-white dark:bg-[#0E131B] border-l border-slate-200 dark:border-slate-800/80 shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none',
            isOpen ? 'translate-x-0' : 'translate-x-full'
          )}
        >
          {/* Drawer Header */}
          <header className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/80 space-y-3 shrink-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Study Tutor
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                  Block {block.order} · {subBlock.id} {subBlock.title}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {messages.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleClearChat}
                    aria-label="Clear conversation for this sub-block"
                    className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#161C26] hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close Study Tutor"
                  className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#161C26] hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Scope Toggle: This Sub-Block vs Whole Block */}
            <div className="flex items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Tutor context scope"
                className="inline-flex items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-[#0B0E14]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'subblock'}
                  onClick={() => setScope('subblock')}
                  className={cn(
                    'px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer',
                    scope === 'subblock'
                      ? 'bg-white dark:bg-[#18202F] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/80'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
                  )}
                >
                  This Sub-Block
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'block'}
                  onClick={() => setScope('block')}
                  className={cn(
                    'px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer',
                    scope === 'block'
                      ? 'bg-white dark:bg-[#18202F] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/80'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
                  )}
                >
                  Whole Block {block.order}
                </button>
              </div>

              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {activeMode.toUpperCase()} · Saved locally
              </span>
            </div>
          </header>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {!hasApiKey ? (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0E14] space-y-3">
                <div className="flex items-start gap-2.5">
                  <KeyRound
                    className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Groq API Key Required
                    </p>
                    <p>
                      Add your Groq API key in Settings to ask questions about{' '}
                      {subBlock.id} or Block {block.order}.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    navigateTo('settings');
                  }}
                  className="inline-flex items-center justify-center min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                >
                  Open Settings
                </button>
              </div>
            ) : messages.length === 0 ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0E14] space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    Ask anything while reading or practicing
                  </p>
                  <p>
                    {scope === 'subblock'
                      ? `Focused on ${subBlock.id} (${subBlock.title}). Highlight any line in the lesson to ask about that exact part, or type below.`
                      : `Using the overview of Block ${block.order} (${block.title}) plus ${subBlock.id}. Highlight any text or ask how topics connect.`}
                  </p>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Quick questions
                  </p>
                  <div className="flex flex-col gap-2">
                    {starterPrompts.map((promptText) => (
                      <button
                        key={promptText}
                        type="button"
                        disabled={isSending}
                        onClick={() => void sendQuestion(promptText)}
                        className="text-left px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] hover:bg-slate-50 dark:hover:bg-[#18202F] text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {promptText}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex flex-col items-end gap-1">
                      {msg.focusedExcerpt ? (
                        <div className="max-w-[85%] text-[11px] text-slate-500 dark:text-slate-400 truncate px-1">
                          Focused: “{msg.focusedExcerpt}”
                        </div>
                      ) : null}
                      <div className="max-w-[85%] rounded-xl px-3.5 py-2.5 bg-blue-600 text-white text-sm leading-relaxed whitespace-pre-wrap">
                        {msg.content}
                      </div>
                    </div>
                  ) : (
                    <div
                      key={msg.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0E14] p-3.5 space-y-2"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Tutor ·{' '}
                        {msg.scope === 'block'
                          ? `Whole Block ${block.order}`
                          : `Sub-Block ${subBlock.id}`}
                      </div>
                      <MarkdownView
                        content={msg.content}
                        className="text-xs sm:text-sm space-y-2.5"
                      />
                    </div>
                  )
                )}
              </div>
            )}

            {isSending ? (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 py-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Thinking...</span>
              </div>
            ) : null}

            {errorMsg ? (
              <div
                role="alert"
                className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle
                    className="w-4 h-4 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{errorMsg}</span>
                </div>
                {errorNeedsSettings ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      navigateTo('settings');
                    }}
                    className="underline font-medium cursor-pointer"
                  >
                    Go to Settings
                  </button>
                ) : null}
              </div>
            ) : null}

            <div ref={messagesEndRef} />
          </div>

          {/* Focused Highlighted Excerpt + Input Composer */}
          <form
            onSubmit={handleSubmit}
            className="p-4 border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0E131B] space-y-3 shrink-0"
          >
            {focusedExcerpt && hasApiKey ? (
              <div className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                      Focused selection
                    </div>
                    <p className="text-xs font-mono text-slate-700 dark:text-slate-300 line-clamp-2">
                      {focusedExcerpt}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFocusedExcerpt(null)}
                    aria-label="Clear highlighted selection"
                    className="p-1 rounded text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() =>
                    void sendQuestion(
                      'Explain this highlighted part in simple words.',
                      focusedExcerpt
                    )
                  }
                  className="text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:underline cursor-pointer disabled:opacity-50"
                >
                  Explain this highlighted part
                </button>
              </div>
            ) : null}

            <div className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={!hasApiKey || isSending}
                rows={2}
                placeholder={
                  !hasApiKey
                    ? 'Configure Groq API key in Settings first'
                    : focusedExcerpt
                    ? 'Ask about the highlighted part (Enter to send)...'
                    : 'Ask a concise question (Enter to send)...'
                }
                aria-label="Ask the Study Tutor a question"
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0E14] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!hasApiKey || isSending || !draft.trim()}
                aria-label="Send question"
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </form>
        </section>
      </div>
    </>
  );
}
