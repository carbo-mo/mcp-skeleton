"use client";

import { needsPerson } from "@/lib/prepared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConversationSummary, StreamEvent, ToolEvent, UiMessage } from "@/lib/types";
import { ATTACHMENT_ACCEPT, attachmentKind, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_MESSAGE, MAX_VISUAL_BYTES, type AttachmentInfo } from "@/lib/attachment-types";
import { formatBytes } from "@/lib/doc-types";
import { DraftChip, SentChip, type DraftAttachment } from "./AttachmentChip";
import { ChoiceCard, NextSteps } from "./Replies";
import { ASK_CHOICE, SUGGEST_NEXT, type Choice, type NextStep } from "@/lib/replies";
import { bus } from "@/events/bus";
import { StreamTranslator } from "@/events/from-stream";
import { DEMOS, playScript, type DemoName } from "@/events/simulator";
import CommandPalette, { type Command } from "./CommandPalette";
import CopyButton from "./CopyButton";
import { useSound } from "@/experience/audio/use-sound";
import { useMode } from "@/experience/mode";
import EventViewer from "./EventViewer";
import DocsPanel from "./DocsPanel";
import { GuideStatus, Scene } from "./Guide";
import LookupStack from "./LookupStack";
import { showSource } from "./show-source";
import { OPEN_SOURCE, type Source, citedIds, linkCitations, plainCitations, sourcesIn } from "@/lib/citations";
import PlanList from "./PlanList";
import WorkPanel from "./WorkPanel";
import TraceView from "./TraceView";
import { partialWhy, stationOf, summaryOf, type StationId } from "@/trace/model";
import { useSceneLink } from "@/trace/scene-link";
import type { TraceSpan } from "@/lib/trace/types";
import Markdown from "./Markdown";
import { useWide } from "@/experience/layout";
import Folded from "./Folded";
import { activityLabel, LiveContext, ToolResult } from "./ToolCard";
import Skeleton from "./Skeleton";
import WelcomeScreen, { JOBS } from "./WelcomeScreen";
import { APP } from "@/config/app";
import BrandMark from "@/components/BrandMark";
import { groupChats } from "@/lib/chat-groups";

function goToLogin() {
  window.location.href = "/login";
}

/** Requested charts first, document sources last. */
const readingRank = (t: ToolEvent) => (t.name === "show_chart" ? 0 : t.name === "search_docs" ? 2 : 1);
const inReadingOrder = (tools: ToolEvent[]) => [...tools].sort((a, b) => readingRank(a) - readingRank(b));

/** The last good call of a reply tool in this message. */
function replyData<T>(m: UiMessage, name: string): T | undefined {
  return m.tools.findLast((t) => t.name === name && t.status === "done")?.data as T | undefined;
}

function AssistantMessage({ m, onAsk, onOther, streaming, live, allSources, simulated, short, last, answer }: { m: UiMessage; short: boolean; simulated: boolean; allSources: Source[]; onAsk: (q: string) => void; onOther: () => void; streaming: boolean; live: boolean; last: boolean; answer?: string }) {
  const sources = sourcesIn(m.tools);
  const cited = citedIds(m.text, sources);
  const thinking = streaming && !m.text && m.tools.every((t) => t.status !== "running");
  const choice = replyData<Choice>(m, ASK_CHOICE);
  const next = replyData<{ suggestions: NextStep[] }>(m, SUGGEST_NEXT);
  const trace = useMemo(() => [...(m.trace ?? [])].sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id)), [m.trace]);
  const [howOpen, setHowOpen] = useState(false);
  const [focus, setFocus] = useState<{ callId?: string; station: StationId; n?: number } | undefined>();
  const howRef = useRef<HTMLDivElement>(null);
  // A station clicked in the 3D world opens the latest answer's trace at that station.
  const { asked } = useSceneLink();
  useEffect(() => {
    if (!asked || !last || streaming || trace.length < 2) return;
    setFocus({ station: asked.station });
    setHowOpen(true);
    requestAnimationFrame(() => howRef.current?.scrollIntoView({ block: "nearest" }));
  }, [asked?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const traced = (callId: string) => !streaming && trace.find((s) => s.callId === callId && !s.parentId);
  const showHow = (callId: string) => {
    const span = traced(callId);
    if (!span) return;
    const station = span.kind === "mcp.tool" && trace.some((s) => s.parentId === span.id && s.kind === "api.endpoint") ? "warehouse" : stationOf(span.kind);
    setFocus({ callId, station });
    setHowOpen(true);
    requestAnimationFrame(() => howRef.current?.scrollIntoView({ block: "nearest" }));
  };
  return (
    <LiveContext.Provider value={live}>
      <article className={`msg msg-assistant ${live ? "msg-new" : ""}`} aria-label="Assistant answer">
        <div className="msg-body">
          {!streaming && trace.length > 1 && <HowLine spans={trace} simulated={simulated} open={howOpen} setOpen={(o) => { setHowOpen(o); if (!o) setFocus(undefined); }} focus={focus} at={howRef} />}
          <PlanList tools={m.tools} finished={!streaming} />
          {streaming && <LookupStack tools={m.tools} streaming />}
          {m.text && (
            <div className={`prose ${streaming ? "prose-live" : ""}`}>
              <Markdown text={linkCitations(m.text, allSources)} streaming={streaming} />
            </div>
          )}
          {inReadingOrder(m.tools).map((t) => {
            // Never hidden: a change to confirm, a chart that was asked for, and the sources.
            const open = !short || needsPerson(t.name) || t.name === "show_chart" || t.name === "search_docs";
            // A plain call, so an empty result gets no "Show details" line.
            const card = ToolResult({ ev: t, onAsk: streaming ? undefined : onAsk, cited });
            if (!card) return card;
            const how = traced(t.id) ? <button type="button" className="link trace-link" onClick={() => showHow(t.id)}>How this was found</button> : null;
            return open ? (
              <div key={t.id} id={`card-${t.id}`} tabIndex={-1} className="result">{card}{how}</div>
            ) : (
              <div key={t.id} id={`card-${t.id}`} tabIndex={-1}><Folded label={activityLabel(t)}>{card}{how}</Folded></div>
            );
          })}
          {streaming && !short && m.tools.filter((t) => t.status === "running").map((t) => <Skeleton key={t.id} tool={t.name} />)}
          {thinking && (
            <div className="loading" role="status" aria-label="Assistant is thinking">
              <span /><span /><span />
            </div>
          )}
          {m.error && <div className="msg-error" role="alert">{m.error}</div>}
          {choice && !streaming && <ChoiceCard choice={choice} onAsk={onAsk} onOther={onOther} active={last && !simulated} answer={answer} />}
          {next && !streaming && last && !simulated && !choice && <NextSteps steps={next.suggestions} onAsk={onAsk} />}
          {!streaming && (
            <div className="msg-foot">
              <LookupStack tools={m.tools} streaming={false} />
              {m.text && <CopyButton label="Copy answer" text={() => plainCitations(m.text, allSources)} />}
            </div>
          )}
        </div>
      </article>
    </LiveContext.Provider>
  );
}

const focusIds = new WeakMap<object, number>();
let focusCount = 0;
/** A number per focus request, so asking for the same station twice still opens it. */
const focusN = (f: object) => focusIds.get(f) ?? (focusIds.set(f, ++focusCount), focusCount);

/** "How I got this answer": one line above the answer that opens its trace. */
function HowLine({ spans, simulated, open, setOpen, focus, at }: { spans: TraceSpan[]; simulated: boolean; open: boolean; setOpen: (o: boolean) => void; focus?: { callId?: string; station: StationId }; at: React.RefObject<HTMLDivElement | null> }) {
  const id = `how-${spans[0]!.turnId}`;
  return (
    <div className="how" ref={at}>
      <button type="button" className="how-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span>How I got this answer</span> <span className="how-sum">{simulated ? "Simulation · " : ""}{summaryOf(spans)}{partialWhy(spans, true) ? " · partial" : ""}</span>
      </button>
      {open && (
        <div id={id} className="how-body">
          <TraceView spans={spans} ended simulated={simulated} focusCall={focus?.callId} ask={focus ? { station: focus.station, n: focusN(focus) } : null} initial={focus?.station ?? (spans.some((s) => s.kind === "api.endpoint") ? "warehouse" : spans.some((s) => s.kind === "rag.tool") ? "library" : undefined)} />
        </div>
      )}
    </div>
  );
}

export default function ChatApp({ banner, signIn = true }: { banner: string; signIn?: boolean }) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [drafts, setDrafts] = useState<DraftAttachment[]>([]);
  const [dropping, setDropping] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [loadingConv, setLoadingConv] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const { mode, setMode, notice, fallBack } = useMode();
  const sound = useSound();
  const menuRef = useRef<HTMLButtonElement>(null);
  const newChatRef = useRef<HTMLButtonElement>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showEvents, setShowEvents] = useState(false);
  const [demo, setDemo] = useState(false);
  const typing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [liveIds, setLiveIds] = useState<ReadonlySet<string>>(new Set());
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const refreshList = useCallback(async () => {
    const res = await fetch("/api/conversations", { cache: "no-store" });
    if (res.status === 401) return goToLogin();
    if (res.ok) setConversations(((await res.json()) as { conversations: ConversationSummary[] }).conversations);
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  useEffect(() => {
    setShowEvents(new URLSearchParams(window.location.search).get("events") === "1");
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Keyboard users move into the opened chat list, and Escape brings them back.
  useEffect(() => {
    if (!sidebarOpen) return;
    const menu = menuRef.current;
    newChatRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setSidebarOpen(false);
      menu?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  const stopTyping = () => {
    if (!typing.current) return;
    clearTimeout(typing.current);
    typing.current = null;
    bus.emit({ type: "user.typing", active: false });
  };
  const onTyping = () => {
    if (typing.current) clearTimeout(typing.current);
    else bus.emit({ type: "user.typing", active: true });
    typing.current = setTimeout(stopTyping, 1500);
  };

  // Auto-scroll while streaming, unless the user has scrolled up.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const openConversation = async (id: string) => {
    if (busy) return;
    bus.emit({ type: "chat.reset" });
    setDemo(false);
    setSidebarOpen(false);
    setActiveId(id);
    setLoadingConv(true);
    try {
      const res = await fetch(`/api/conversations/${id}`, { cache: "no-store" });
      if (res.status === 401) return goToLogin();
      if (!res.ok) {
        setMessages([]);
        await refreshList();
        return;
      }
      const loaded = ((await res.json()) as { messages: UiMessage[] }).messages;
      setMessages(loaded);
      // How each saved answer was made, for the trace views.
      bus.emit({ type: "trace.restore", traces: loaded.filter((m) => m.role === "assistant" && m.trace?.length).map((m) => m.trace!) });
      stickToBottom.current = true;
    } finally {
      setLoadingConv(false);
    }
  };

  const newChat = () => {
    if (busy) return;
    bus.emit({ type: "chat.reset" });
    setDemo(false);
    setActiveId(undefined);
    setMessages([]);
    setSidebarOpen(false);
    inputRef.current?.focus();
  };

  const deleteConversation = async (id: string) => {
    if (busy || !window.confirm("Delete this conversation?")) return;
    const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (res.status === 401) return goToLogin();
    if (id === activeId) newChat();
    await refreshList();
  };

  const signOut = async () => {
    await fetch("/api/logout", { method: "POST" });
    goToLogin();
  };

  const updateAssistant = (fn: (m: UiMessage) => UiMessage) =>
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (!last || last.role !== "assistant") return prev;
      return [...prev.slice(0, -1), fn(last)];
    });

  const applyEvent = (ev: StreamEvent) => {
    switch (ev.type) {
      case "conversation":
        setActiveId(ev.id);
        setConversations((prev) =>
          prev.some((c) => c.id === ev.id)
            ? prev
            : [{ id: ev.id, title: ev.title, updatedAt: new Date().toISOString() }, ...prev],
        );
        break;
      case "text":
        updateAssistant((m) => ({ ...m, text: m.text + ev.delta }));
        break;
      case "tool_start": {
        const t: ToolEvent = { id: ev.id, name: ev.name, args: ev.args, status: "running" };
        updateAssistant((m) => ({ ...m, tools: [...m.tools, t] }));
        break;
      }
      case "tool_result":
        updateAssistant((m) => ({
          ...m,
          tools: m.tools.map((t) =>
            t.id === ev.id ? { ...t, status: ev.ok ? "done" : "error", data: ev.data, error: ev.error } : t,
          ),
        }));
        break;
      case "error":
        updateAssistant((m) => ({
          ...m,
          error: ev.message,
          tools: m.tools.map((t) => (t.status === "running" ? { ...t, status: "error" } : t)),
        }));
        break;
      case "span":
        updateAssistant((m) => {
          const rest = (m.trace ?? []).filter((x) => x.id !== ev.span.id);
          return { ...m, trace: [...rest, ev.span].slice(-200) };
        });
        break;
      case "done":
        break;
    }
  };

  const setDraft = (key: string, patch: Partial<DraftAttachment>) =>
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  /** Upload right away, so Send only has to pass ids. */
  const attachFiles = async (files: File[]) => {
    const room = MAX_ATTACHMENTS_PER_MESSAGE - drafts.filter((d) => d.status !== "error").length;
    const rows = files.map((file, i) => ({ key: `${Date.now()}-${i}-${file.name}`, file }));
    setDrafts((prev) => [...prev, ...rows.map(({ key, file }) => ({ key, name: file.name, status: "uploading" as const }))]);
    if (fileRef.current) fileRef.current.value = "";
    await Promise.all(
      rows.map(async ({ key, file }, i) => {
        const kind = attachmentKind(file.name);
        const limit = kind === "image" ? MAX_VISUAL_BYTES : MAX_ATTACHMENT_BYTES;
        if (i >= room) return setDraft(key, { status: "error", message: `At most ${MAX_ATTACHMENTS_PER_MESSAGE} files per message` });
        if (!kind) return setDraft(key, { status: "error", message: "This file type can't be attached" });
        if (file.size > limit) return setDraft(key, { status: "error", message: `Larger than ${formatBytes(limit)}` });
        const body = new FormData();
        body.append("file", file);
        try {
          const res = await fetch("/api/attachments", { method: "POST", body });
          if (res.status === 401) return goToLogin();
          const json = (await res.json().catch(() => ({}))) as { attachment?: AttachmentInfo; error?: string };
          if (res.ok && json.attachment) setDraft(key, { status: "ready", info: json.attachment });
          else setDraft(key, { status: "error", message: json.error ?? `Upload failed (${res.status})` });
        } catch {
          setDraft(key, { status: "error", message: "Connection lost" });
        }
      }),
    );
  };

  const removeDraft = (d: DraftAttachment) => {
    setDrafts((prev) => prev.filter((x) => x.key !== d.key));
    if (d.info) void fetch(`/api/attachments/${d.info.id}`, { method: "DELETE" }).catch(() => {});
  };

  const uploading = drafts.some((d) => d.status === "uploading");
  const ready = drafts.flatMap((d) => (d.status === "ready" && d.info ? [d.info] : []));

  const send = async (raw: string) => {
    const text = raw.trim();
    if ((!text && !ready.length) || busy || uploading) return;
    const attachments = ready;
    const now = new Date().toISOString();
    setMessages((prev) => [
      // Simulated messages never mix with a real chat.
      ...(demo ? [] : prev),
      { id: `u-${now}`, role: "user", text, tools: [], ...(attachments.length ? { attachments } : {}), createdAt: now },
      { id: `a-${now}`, role: "assistant", text: "", tools: [], createdAt: now },
    ]);
    setLiveIds((s) => new Set([...s, `a-${now}`]));
    setDemo(false);
    setInput("");
    setDrafts([]);
    stopTyping();
    setBusy(true);
    stickToBottom.current = true;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const requestId = crypto.randomUUID();
    const events = new StreamTranslator(requestId);
    const sourceCalls = new Set<string>();
    let opened: string | undefined;
    const handle = (ev: StreamEvent) => {
      applyEvent(ev);
      if (ev.type === "tool_result" && ev.ok && sourceCalls.has(ev.id)) opened = String((ev.data as { id?: unknown } | undefined)?.id ?? "");
      if (ev.type === "tool_start" && ev.name === OPEN_SOURCE) sourceCalls.add(ev.id);
      events.translate(ev).forEach((e) => bus.emit(e));
    };
    bus.emit({ type: "llm.request.start", requestId });

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: activeId, message: text, attachmentIds: attachments.map((a) => a.id) }),
        signal: ctrl.signal,
      });
      if (res.status === 401) return goToLogin();
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        handle({ type: "error", message: err.error ?? `Request failed (${res.status}).` });
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) handle(JSON.parse(line) as StreamEvent);
        }
      }
    } catch (err) {
      if (ctrl.signal.aborted) handle({ type: "error", message: "Stopped." });
      else handle({ type: "error", message: "Connection lost. Please try again." });
      if (!ctrl.signal.aborted) console.error(err);
    } finally {
      events.end("error").forEach((e) => bus.emit(e));
      setBusy(false);
      abortRef.current = null;
      void refreshList();
      inputRef.current?.focus();
      // Opened once the answer is complete, so new text does not scroll it away.
      if (opened) {
        const id = opened;
        stickToBottom.current = false;
        setTimeout(() => showSource(id), 80);
      }
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(input);
    }
  };

  const runDemo = async (which: DemoName) => {
    const { question, script } = DEMOS[which];
    if (busy) return;
    const now = new Date().toISOString();
    const requestId = `demo-${now}`;
    const ctrl = new AbortController();
    const events = new StreamTranslator(requestId);
    abortRef.current = ctrl;
    setDemo(true);
    setActiveId(undefined);
    setSidebarOpen(false);
    setLiveIds((s) => new Set([...s, `a-${now}`]));
    setMessages([
      { id: `u-${now}`, role: "user", text: question, tools: [], createdAt: now },
      { id: `a-${now}`, role: "assistant", text: "", tools: [], createdAt: now },
    ]);
    setBusy(true);
    stickToBottom.current = true;
    const handle = (ev: StreamEvent) => {
      applyEvent(ev);
      events.translate(ev).forEach((e) => bus.emit(e, true));
    };
    // A fresh start: the robot, the work panel and the trace forget the last answer.
    bus.emit({ type: "chat.reset" }, true);
    bus.emit({ type: "llm.request.start", requestId }, true);
    try {
      await playScript(script, handle, ctrl.signal);
      if (ctrl.signal.aborted) handle({ type: "error", message: "Stopped." });
    } finally {
      events.end("error").forEach((e) => bus.emit(e, true));
      setBusy(false);
      abortRef.current = null;
    }
  };

  // Start the demo once when the page is opened with ?demo=1.
  const demoStarted = useRef(false);
  useEffect(() => {
    const which = new URLSearchParams(window.location.search).get("demo");
    const name = which === "1" ? "tour" : which;
    if (demoStarted.current || !name || !Object.hasOwn(DEMOS, name)) return;
    demoStarted.current = true;
    // A short wait lets listeners, such as the event viewer, connect first.
    setTimeout(() => void runDemo(name as DemoName), 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commands: Command[] = [
    { id: "new", group: "Action", label: "New chat", run: newChat },
    { id: "docs", group: "Action", label: "Open documentation", run: () => setDocsOpen(true) },
    { id: "demo", group: "Action", label: "Play the 60-second simulation", run: () => void runDemo("tour") },
    { id: "demo-trace", group: "Action", label: "Play the Trace World simulation", run: () => void runDemo("trace") },
    { id: "day", group: "Action", label: "Simulate a working day", run: () => void runDemo("day") },
    { id: "mode", group: "Action", label: mode === "3d" ? "Switch to Simple mode" : "Switch to 3D mode", run: () => setMode(mode === "3d" ? "simple" : "3d") },
    { id: "sound", group: "Action", label: sound.on ? "Turn sound off" : "Turn sound on", run: sound.toggle },
    { id: "events", group: "Action", label: showEvents ? "Hide live events" : "Show live events", run: () => setShowEvents((s) => !s) },
    ...JOBS.flatMap((j) => j.asks.map((q) => ({ id: q, group: j.name, label: q, run: () => void send(q) }))),
    ...conversations.map((c) => ({ id: c.id, group: "Chat", label: c.title, run: () => void openConversation(c.id) })),
  ];

  // Beside the big scene, results start as one line each.
  const short = useWide() && mode === "3d";
  // An answer may point back at a passage found for an earlier one.
  const allSources = sourcesIn(messages.flatMap((m) => m.tools));
  const last = messages.at(-1);
  const spoken = !busy && last?.role === "assistant" && liveIds.has(last.id) ? `${demo ? "Simulation. " : ""}${last.error ? `${last.error} ` : ""}${plainCitations(last.text, allSources).replace(/[*_#`|]/g, "")}` : "";
  const groups = groupChats(conversations, search);
  const ask = (q: string) => void send(q);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const closeDocs = useCallback(() => setDocsOpen(false), []);

  return (
    <div className={`app mode-${mode} ${sidebarOpen ? "sidebar-open" : ""}`}>
      <a className="skip" href="#message" onClick={(e) => { e.preventDefault(); inputRef.current?.focus(); }}>Skip to the message box</a>
      <aside className="sidebar" aria-label="Chats">
        <div className="brand">
          <BrandMark />
          <div>
            <div className="brand-name">{APP.name}</div>
            <div className="brand-sub">{APP.tagline}</div>
          </div>
        </div>
        <button ref={newChatRef} className="btn btn-primary new-chat" onClick={newChat} disabled={busy}>
          New chat
        </button>
        <input
          className="chat-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search chats" aria-label="Search chats by title"
        />
        <nav className="history" aria-label="Conversations">
          {conversations.length === 0 && <p className="muted small history-empty">No conversations yet.</p>}
          {conversations.length > 0 && groups.length === 0 && <p className="history-empty">No chats match.</p>}
          {groups.map((g) => (
            <section key={g.name}>
              <h2>{g.name}</h2>
              {g.chats.map((c) => (
            <div key={c.id} className={`history-item ${c.id === activeId ? "active" : ""}`}>
              <button className="history-title" onClick={() => void openConversation(c.id)} disabled={busy} title={c.title}>
                {c.title}
              </button>
              <button
                className="history-delete"
                onClick={() => void deleteConversation(c.id)}
                disabled={busy}
                aria-label={`Delete ${c.title}`}
                title="Delete"
              >
                ×
              </button>
            </div>
          ))}
            </section>
          ))}
        </nav>
        <button
          className="btn btn-ghost sidebar-btn"
          onClick={() => {
            setSidebarOpen(false);
            setDocsOpen(true);
          }}
        >
          Documentation
        </button>
        {signIn && (
          <button className="btn btn-ghost sign-out" onClick={() => void signOut()}>
            Sign out
          </button>
        )}
      </aside>
      <div className="scrim" onClick={() => setSidebarOpen(false)} />
      <CommandPalette open={paletteOpen} onClose={closePalette} commands={commands} />
      {showEvents && <EventViewer />}
      <DocsPanel open={docsOpen} onClose={closeDocs} />

      <main className="main">
        <Scene mode={mode} onFail={fallBack} />
        <header className="topbar">
          <button ref={menuRef} className="btn btn-ghost menu" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(true)} aria-label="Open conversations">
            ☰
          </button>
          <h1>{demo ? "Simulation" : conversations.find((c) => c.id === activeId)?.title ?? "New chat"}</h1>
          <div className="mode-switch" role="group" aria-label="View">
            <button type="button" aria-pressed={mode === "3d"} onClick={() => setMode("3d")}>3D</button>
            <button type="button" aria-pressed={mode === "simple"} onClick={() => setMode("simple")}>Simple</button>
          </div>
          <button type="button" className="tool-btn sound" aria-pressed={sound.on} aria-label="Sound" title={sound.on ? "Sound is on" : "Sound is off"} onClick={sound.toggle}>
            <svg viewBox="0 0 20 20" aria-hidden><path d="M2 7h4l5-4v14l-5-4H2z" />{sound.on ? <path className="sound-line" d="M13.5 7q2 3 0 6M16 5q3.6 5 0 10" /> : <path className="sound-line" d="M14 8l4 4M18 8l-4 4" />}</svg>
          </button>
          <button type="button" className="tool-btn" onClick={() => setPaletteOpen(true)} aria-keyshortcuts="Control+K Meta+K">Quick actions <kbd>Ctrl K</kbd></button>
          {demo && <span className="pill pill-demo">Simulation</span>}
          {banner && <span className="pill">{banner}</span>}
        </header>

        {/* Read out once, when the answer is complete, not word by word. */}
        <div className="sr-only" aria-live="polite">{spoken}</div>
        {notice && <p className="mode-notice" role="status">{notice}</p>}
        <div className="messages" ref={scrollRef} onScroll={onScroll} tabIndex={0} role="region" aria-label="Messages">
          <div className="messages-inner">
            {loadingConv && <p className="muted center">Loading…</p>}
            {!loadingConv && messages.length === 0 && (
              <WelcomeScreen onAsk={ask} onAttach={() => fileRef.current?.click()} />
            )}
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={m.id} className={`msg msg-user ${m.id.startsWith("u-") ? "msg-new" : ""}`}>
                  <div className="msg-user-body">
                    {!!m.attachments?.length && (
                      <div className="att-list">
                        {m.attachments.map((a) => (
                          <SentChip key={a.id} a={a} canAdd={!demo} />
                        ))}
                      </div>
                    )}
                    {m.text && <div className="bubble">{m.text}</div>}
                  </div>
                </div>
              ) : (
                <AssistantMessage
                  key={m.id}
                  m={m}
                  short={short}
                  simulated={demo}
                  allSources={allSources}
                  onAsk={ask}
                  onOther={() => inputRef.current?.focus()}
                  streaming={busy && i === messages.length - 1}
                  live={liveIds.has(m.id)}
                  last={i === messages.length - 1}
                  answer={messages[i + 1]?.role === "user" ? messages[i + 1]!.text : undefined}
                />
              ),
            )}
          </div>
        </div>

        <form
          className={`composer ${dropping ? "composer-drop" : ""}`}
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setDropping(false);
            void attachFiles([...e.dataTransfer.files]);
          }}
        >
          {drafts.length > 0 && (
            <div className="att-list att-drafts">
              {drafts.map((d) => (
                <DraftChip key={d.key} d={d} onRemove={() => removeDraft(d)} />
              ))}
            </div>
          )}
          <div className="composer-inner">
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              accept={ATTACHMENT_ACCEPT}
              onChange={(e) => void attachFiles([...(e.target.files ?? [])])}
            />
            <button
              type="button"
              className="btn btn-ghost att-clip"
              onClick={() => fileRef.current?.click()}
              aria-label="Attach files"
              title="Attach files: PDF, JPG/PNG, Word, Excel, CSV, text or email"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21.4 11.1l-9.2 9.2a6 6 0 01-8.5-8.5l9.2-9.2a4 4 0 015.7 5.7l-9.2 9.2a2 2 0 01-2.8-2.8l8.5-8.5" />
              </svg>
            </button>
            <textarea
              ref={inputRef}
              id="message"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                onTyping();
              }}
              onKeyDown={onKeyDown}
              onPaste={(e) => {
                const files = [...e.clipboardData.files];
                if (!files.length) return;
                e.preventDefault();
                void attachFiles(files);
              }}
              placeholder={drafts.length ? "Ask about the attached files…" : `Ask ${APP.name}…`}
              rows={1}
              maxLength={4000}
              autoFocus
              aria-label="Message"
            />
            {busy ? (
              <button type="button" className="btn btn-stop" onClick={() => abortRef.current?.abort()}>
                Stop
              </button>
            ) : (
              <button type="submit" className="btn btn-primary" disabled={uploading || (!input.trim() && !ready.length)}>
                Send
              </button>
            )}
          </div>
          <GuideStatus mode={mode} />
          <WorkPanel />
          <p className="hint muted small">Answers can be wrong. Check important details in {APP.apiName}.</p>
        </form>
      </main>
    </div>
  );
}
