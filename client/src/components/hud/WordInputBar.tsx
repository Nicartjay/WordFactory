import { type RefObject } from "react";
import { RotateCw, Send, Keyboard, X, ScrollText } from "lucide-react";
import { useGameStore } from "../../store/gameStore";

interface WordInputBarProps {
  compact: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  isKeyboardOpen: boolean;
}

export function WordInputBar({
  compact,
  inputRef,
  isKeyboardOpen,
}: WordInputBarProps) {
  const room = useGameStore((s) => s.room);
  const playerId = useGameStore((s) => s.playerId);
  const privateState = useGameStore((s) => s.privateState);
  const typedWord = useGameStore((s) => s.typedWord);
  const activePath = useGameStore((s) => s.activePath);
  const lastSubmitError = useGameStore((s) => s.lastSubmitError);
  const inputShakeSeq = useGameStore((s) => s.inputShakeSeq);
  const setTypedWord = useGameStore((s) => s.setTypedWord);
  const clearInput = useGameStore((s) => s.clearInput);
  const submitCurrentWord = useGameStore((s) => s.submitCurrentWord);
  const rotateTray90 = useGameStore((s) => s.rotateTray90);

  const me = room?.players.find((p) => p.id === playerId);
  const isClassic = room?.config.ruleset === "CLASSIC";
  const surgeMeter = me?.surgeMeter ?? 0;
  const minLen = me?.activeEffects.some(
    (e) => e.type === "ALLOW_TWO_LETTER" && e.expiresAt > Date.now()
  )
    ? 2
    : room?.config.minWordLength ?? 3;

  const isTraceable = typedWord.length > 0 && activePath.length > 0;
  const isReadyLength = isTraceable && typedWord.length >= minLen;
  const isAlreadyFound = Boolean(
    typedWord.length >= minLen &&
      privateState?.foundWords.some((w) => w.word === typedWord)
  );
  const hintWords = privateState?.hintWords ?? [];

  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!typedWord.trim()) return;
    submitCurrentWord();
  };

  const toggleKeyboard = () => {
    if (isKeyboardOpen || document.activeElement === inputRef.current) {
      inputRef.current?.blur();
    } else {
      inputRef.current?.focus();
    }
  };

  return (
    <div className="shrink-0 w-full max-w-2xl mx-auto px-2 pt-1">
      {/* Whisper hints strip (if Lexicon Whisper card was cast!) */}
      {hintWords.length > 0 && (
        <div className="flex items-center gap-1.5 mb-1 px-1 overflow-x-auto no-scrollbar">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-200 shrink-0">
            <ScrollText className="w-3 h-3" /> Hints:
          </span>
          {hintWords.map((w) => (
            <button
              key={w}
              type="button"
              onMouseDown={keepFocus}
              onClick={() => setTypedWord(w)}
              className="px-2 py-0.5 rounded-md bg-teal-100 border border-teal-300 text-teal-900 font-mono-num text-[10px] font-extrabold shrink-0"
            >
              {w}
            </button>
          ))}
        </div>
      )}

      {/* Combo Distraction Surge Progress Bar (Magic mode only) */}
      {!isClassic && (
        <div className="w-full h-1.5 bg-[#120b06]/80 ring-1 ring-[#c9a25a]/30 rounded-sm overflow-hidden mb-1">
          <div
            className="h-full transition-all duration-300 rounded-sm"
            style={{
              width: `${Math.min(100, surgeMeter)}%`,
              background:
                surgeMeter >= 75
                  ? "linear-gradient(90deg, #F59E0B, #EF4444)"
                  : "linear-gradient(90deg, #10B981, #F59E0B)",
            }}
          />
        </div>
      )}

      {/* Main Typable Word Bar */}
      <form
        key={inputShakeSeq}
        onSubmit={handleSubmit}
        className={`flex items-center gap-1.5 ${
          inputShakeSeq > 0 && lastSubmitError ? "animate-input-shake" : ""
        }`}
      >
        <div
          className={`relative flex-1 flex items-center bg-[#f6eedd] border-2 rounded-lg overflow-hidden shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition-colors ${
            compact ? "h-[38px]" : "h-[44px]"
          } ${
            lastSubmitError
              ? "border-rose-500 bg-rose-50/40"
              : isAlreadyFound
              ? "border-amber-400"
              : isReadyLength
              ? "border-emerald-500 shadow-[0_0_0_2px_rgba(16,185,129,0.18)]"
              : typedWord.length > 0 && !isTraceable
              ? "border-rose-400"
              : "border-[#c9a25a]/70 focus-within:border-[#e0a932]"
          }`}
        >
          <input
            ref={inputRef}
            type="text"
            value={typedWord}
            onChange={(e) => setTypedWord(e.target.value)}
            disabled={room?.phase !== "PLAYING"}
            placeholder={
              lastSubmitError
                ? lastSubmitError
                : "Type word or swipe..."
            }
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            className="w-full h-full pl-3 pr-20 bg-transparent font-mono-num font-extrabold uppercase tracking-wider text-sm sm:text-base text-[#241E1A] placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:font-medium placeholder:text-xs placeholder:text-[#85755f] focus:outline-none"
          />

          {/* Live inline pathfinder status badge */}
          <div className="absolute right-1.5 flex items-center gap-1">
            {typedWord.length > 0 && (
              <>
                {isAlreadyFound ? (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9.5px] font-bold">
                    USED
                  </span>
                ) : !isTraceable ? (
                  <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[9.5px] font-bold">
                    NO PATH
                  </span>
                ) : isReadyLength ? (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9.5px] font-extrabold">
                    READY
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9.5px] font-bold">
                    {typedWord.length}/{minLen}
                  </span>
                )}
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={clearInput}
                  className="p-1 text-[#8D7F6E] hover:text-[#241E1A]"
                  aria-label="Clear word"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Submit Word Button */}
        <button
          type="submit"
          onMouseDown={keepFocus}
          disabled={!typedWord.trim() || room?.phase !== "PLAYING"}
          className={`shrink-0 px-3 rounded-lg border-b-[3px] font-display font-bold text-xs text-[#fffdf8] flex items-center justify-center gap-1 active:translate-y-[2px] active:border-b-[1px] transition-all disabled:opacity-45 ${
            compact ? "h-[38px]" : "h-[44px]"
          } ${
            isReadyLength && !isAlreadyFound
              ? "bg-[#186b52] hover:bg-[#145c46] border-[#0c3f30]"
              : "bg-[#c4841d] hover:bg-[#b87a18] border-[#7e520d]"
          }`}
          aria-label="Submit word"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">FORGE</span>
        </button>

        {/* Rotate 3D Factory Tray 90° */}
        <button
          type="button"
          onMouseDown={keepFocus}
          onClick={rotateTray90}
          className={`shrink-0 w-[38px] rounded-lg bg-[#f6eedd] hover:bg-[#efe3c8] border-b-[3px] border-[#bfa97f] text-[#3d3228] flex items-center justify-center active:translate-y-[2px] active:border-b-[1px] transition-all ${
            compact ? "h-[38px]" : "h-[44px] w-[42px]"
          }`}
          title="Rotate 3D Tray 90°"
          aria-label="Rotate 3D Tray 90 degrees"
        >
          <RotateCw className="w-4 h-4" />
        </button>

        {/* Mobile Keyboard Toggle (switch easily between Typing & 3D Swiping) */}
        <button
          type="button"
          onClick={toggleKeyboard}
          className={`shrink-0 w-[38px] rounded-lg border flex items-center justify-center active:scale-95 transition-colors sm:hidden ${
            compact ? "h-[38px]" : "h-[44px]"
          } ${
            isKeyboardOpen
              ? "bg-[#c4841d] text-[#fffdf8] border-[#7e520d]"
              : "bg-[#f6eedd] text-[#3d3228] border-[#bfa97f]"
          }`}
          title="Toggle virtual keyboard"
          aria-label="Toggle keyboard"
        >
          <Keyboard className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
