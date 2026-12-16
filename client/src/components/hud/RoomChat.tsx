import { useEffect, useRef, useState } from "react";
import { MessageSquare, SendHorizontal } from "lucide-react";
import { useGameStore } from "../../store/gameStore";
import { WizardAvatar } from "./WizardAvatar";

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function RoomChat() {
  const chatMessages = useGameStore((s) => s.chatMessages);
  const playerId = useGameStore((s) => s.playerId);
  const connected = useGameStore((s) => s.connected);
  const sendChat = useGameStore((s) => s.sendChat);
  const markChatRead = useGameStore((s) => s.markChatRead);

  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    markChatRead();
  }, [markChatRead, chatMessages.length]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [chatMessages.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !connected || sending) return;
    setSending(true);
    setSendError(null);
    setDraft("");
    const res = await sendChat(text);
    setSending(false);
    if (!res.ok) {
      setDraft(text);
      setSendError(res.error ?? "Could not send message.");
    }
    inputRef.current?.focus();
  };

  return (
    <div className="flex flex-col rounded-xl bg-[#F3ECDD] border border-[#DFD1B8] overflow-hidden min-h-[240px] max-h-[300px] md:min-h-[340px] md:max-h-[420px]">
      {/* Chat header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#ECE2CE] border-b border-[#DDD0B8]">
        <div className="flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5 text-[#8C611B]" />
          <h3 className="font-display font-bold text-xs uppercase tracking-wider text-[#3A2D23]">
            Room Chat
          </h3>
        </div>
        {chatMessages.length > 0 && (
          <span className="font-mono-num text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[#E1D4BB] text-[#5B4C3B]">
            {chatMessages.length}
          </span>
        )}
      </div>

      {/* Scrollable message feed */}
      <div
        ref={listRef}
        role="log"
        aria-live="polite"
        aria-label="Room chat messages"
        className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2.5 space-y-2 select-text"
      >
        {chatMessages.length === 0 ? (
          <div className="h-full min-h-[120px] flex flex-col items-center justify-center text-center px-4 text-[#85755F]">
            <MessageSquare className="w-5 h-5 mb-1.5 opacity-45" />
            <p className="text-xs font-semibold">No messages yet</p>
            <p className="text-[11px] opacity-85 mt-0.5">
              Say hello to your friends before the round starts.
            </p>
          </div>
        ) : (
          chatMessages.map((msg) => {
            if (msg.kind === "SYSTEM") {
              return (
                <div
                  key={msg.id}
                  className="flex items-center justify-center py-0.5"
                >
                  <span className="px-2.5 py-0.5 rounded-full bg-[#E8DEC8] text-[10.5px] font-semibold italic text-[#6E5F4E] text-center">
                    {msg.text}
                  </span>
                </div>
              );
            }

            const isMe = msg.playerId === playerId;
            return (
              <div
                key={msg.id}
                className={`flex items-end gap-1.5 ${
                  isMe ? "justify-end" : "justify-start"
                }`}
              >
                {!isMe && (
                  <div className="shrink-0 mb-0.5">
                    <WizardAvatar avatar={msg.avatar ?? "arcanist"} size="sm" />
                  </div>
                )}

                <div
                  className={`max-w-[82%] rounded-xl px-2.5 py-1.5 border shadow-[0_1px_1px_rgba(36,30,26,0.06)] ${
                    isMe
                      ? "bg-[#F6E4B7] border-[#D9B76B] rounded-br-sm"
                      : "bg-[#FFFDF8] border-[#DFD1B8] rounded-bl-sm"
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2 mb-0.5">
                    <span
                      className={`text-[10.5px] font-extrabold truncate ${
                        isMe ? "text-[#7A5110]" : "text-[#3A2D23]"
                      }`}
                    >
                      {isMe ? "You" : msg.playerName ?? "Wizard"}
                    </span>
                    <span className="font-mono-num text-[9px] text-[#8B7B67] shrink-0">
                      {formatTime(msg.timestamp)}
                    </span>
                  </div>
                  <p className="text-xs leading-snug text-[#241E1A] break-words whitespace-pre-wrap">
                    {msg.text}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Inline error hint */}
      {sendError && (
        <div className="px-2.5 py-1 bg-rose-100 border-t border-rose-200 text-[10.5px] font-semibold text-rose-800">
          {sendError}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 p-2 bg-[#ECE2CE] border-t border-[#DDD0B8]"
      >
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (sendError) setSendError(null);
          }}
          maxLength={200}
          disabled={!connected}
          placeholder={connected ? "Write a message..." : "Reconnecting..."}
          aria-label="Room chat message"
          className="min-w-0 flex-1 rounded-lg border border-[#D4C4A8] bg-[#FFFDF8] px-2.5 py-1.5 text-xs font-medium text-[#241E1A] placeholder:text-[#8B7A63] focus:border-[#B87D1E] focus:outline-none focus:ring-2 focus:ring-[#B87D1E]/20 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!connected || sending || draft.trim().length === 0}
          aria-label="Send message"
          className="shrink-0 flex items-center justify-center rounded-lg border-b-2 border-[#7E520D] bg-[#C4841D] hover:bg-[#B77917] px-2.5 py-1.5 text-[#FFFDF8] transition-colors active:translate-y-[1px] disabled:opacity-40"
        >
          <SendHorizontal className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
