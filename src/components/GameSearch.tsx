'use client';

import { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { pinyin } from 'pinyin-pro';
import type { Character } from '@/types/character';
import { findCharacterByName } from '@/lib/game-engine';
import charactersData from '@/data/characters.json';

const allCharacters: Character[] = charactersData as Character[];

// 预计算拼音索引
const pinyinIndex = new Map<Character, string[]>();
function getPinyin(c: Character): string[] {
  if (pinyinIndex.has(c)) return pinyinIndex.get(c)!;
  const py = pinyin(c.name, { toneType: 'none', type: 'array' });
  const initials = py.map(s => s[0]).join('');
  pinyinIndex.set(c, [py.join(''), initials]);
  return [py.join(''), initials];
}

function rankResults(query: string): Character[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const ranked: { char: Character; score: number }[] = [];

  for (const c of allCharacters) {
    const nameLow = c.name.toLowerCase();
    const nameEnLow = c.nameEn.toLowerCase();
    const [py, initials] = getPinyin(c);

    // 精确匹配
    if (nameLow === q || nameEnLow === q) { ranked.push({ char: c, score: 100 }); continue; }

    // 拼音精确匹配
    if (py === q) { ranked.push({ char: c, score: 95 }); continue; }

    // 开头匹配
    if (nameLow.startsWith(q) || nameEnLow.startsWith(q)) { ranked.push({ char: c, score: 80 }); continue; }

    // 拼音开头匹配
    if (py.startsWith(q)) { ranked.push({ char: c, score: 75 }); continue; }

    // 首字母匹配
    if (initials === q) { ranked.push({ char: c, score: 70 }); continue; }
    if (initials.startsWith(q)) { ranked.push({ char: c, score: 65 }); continue; }

    // 包含匹配
    if (nameLow.includes(q) || nameEnLow.includes(q)) { ranked.push({ char: c, score: 50 }); continue; }
    if (py.includes(q)) { ranked.push({ char: c, score: 45 }); continue; }
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, 12).map(r => r.char);
}

interface GameSearchProps {
  onGuess: (character: Character) => void;
  disabled: boolean;
  /** 等待上一猜的服务端回执时只拦提交，输入框保留焦点。 */
  pending?: boolean;
  guessedIds: Set<string>;
  remainingGuesses?: number; // 剩余猜测次数，≤3 时输入框红色预警
  /**
   * 输入框占位文案。**默认值是原本写死的那句**，所以不传参的调用方（/game）
   * 行为与之前逐字一致；海龟汤传自己的 i18n 键。
   */
  placeholder?: string;
}

export function GameSearch({
  onGuess, disabled, pending = false, guessedIds, remainingGuesses,
  placeholder = '输入干员名字或拼音...',
}: GameSearchProps) {
  const [query, setQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isComposing, setIsComposing] = useState(false);
  const [shaking, setShaking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardSelection = useRef(false);
  const pointer = useRef<{ x: number; y: number } | null>(null);

  // 展示和回车共用当前输入的候选，避免快速补全后提交上一轮结果。
  const results = useMemo(() => isComposing ? [] : rankResults(query).filter(c => !guessedIds.has(c.id)),
    [query, guessedIds, isComposing]);
  const selectedIndex = results.findIndex(c => c.id === selectedId);

  // 新查询的默认回车项是首条。即便新旧列表一样长也要重置滚动位置。
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [query]);

  // 只跟随方向键滚动，鼠标划过和手指滑动时保持列表原位。
  useLayoutEffect(() => {
    const option = listRef.current?.children[selectedIndex];
    if (!keyboardSelection.current || !option) return;
    // 横竖屏切换或软键盘收起时，列表高度会变化，选中项的索引却不变。
    const reveal = () => {
      if (!keyboardSelection.current || document.activeElement !== inputRef.current) return;
      option.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    };
    reveal();
    window.addEventListener('resize', reveal);
    return () => window.removeEventListener('resize', reveal);
  }, [selectedIndex, showDropdown]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
        setSelectedId(null);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const selectChar = (character: Character) => {
    if (disabled || pending) return;
    onGuess(character);
    setQuery('');
    setSelectedId(null);
    setShowDropdown(false);
    inputRef.current?.focus();
  };

  // 滚动会让新选项移到静止指针下。WebKit 的 movementX/Y 还可能恒为零。
  const moveOverOption = (e: React.PointerEvent, id: string) => {
    if (e.pointerType !== 'mouse') return;
    const last = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (!e.movementX && !e.movementY && (!last || (last.x === e.clientX && last.y === e.clientY))) return;
    keyboardSelection.current = false;
    setSelectedId(id);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isComposing || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!results.length) return;
      e.preventDefault();
      const next = selectedIndex + (e.key === 'ArrowDown' ? 1 : -1);
      keyboardSelection.current = true;
      pointer.current = null;
      setShowDropdown(true);
      setSelectedId(results[Math.max(0, Math.min(next, results.length - 1))].id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (disabled || pending || !query.trim()) return;
      // 显式选项优先。完整名称已猜过时不自动猜另一个同前缀的干员。
      const selected = showDropdown && selectedIndex >= 0 ? results[selectedIndex] : undefined;
      const char = selected ?? findCharacterByName(allCharacters, query) ?? (showDropdown ? results[0] : undefined);
      if (!char || guessedIds.has(char.id)) setShaking(true);
      else selectChar(char);
    } else if (e.key === 'Escape') {
      setSelectedId(null);
      setShowDropdown(false);
    }
  };

  const formatRarity = (r: number) => '★'.repeat(r) + '☆'.repeat(6 - r);

  return (
    <div ref={containerRef} className="search-box">
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={e => {
          pointer.current = null;
          setQuery(e.target.value);
          setSelectedId(null);
          setShowDropdown(true);
        }}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => setIsComposing(true)}
        onCompositionEnd={() => setIsComposing(false)}
        onFocus={() => setShowDropdown(true)}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={disabled}
        className={`search-input game-search-input${remainingGuesses !== undefined && remainingGuesses <= 3 ? ' low-guesses' : ''}${shaking ? ' shake' : ''}`}
        onAnimationEnd={() => setShaking(false)}
      />

      {!disabled && showDropdown && results.length > 0 && (
        <div className="search-dropdown" ref={listRef}>
          {results.map((char, i) => (
            <button
              key={char.id}
              onClick={() => selectChar(char)}
              disabled={disabled || pending}
              className={i === selectedIndex ? 'opt active' : 'opt'}
              onPointerMove={e => moveOverOption(e, char.id)}
            >
              <b>{char.name}</b>
              <span className="od">{char.class}</span>
              <span className="od">{formatRarity(char.rarity)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
