import { diffChars, diffWordsWithSpace } from 'diff'

export function Logo() {
  return (
    <div class="logo" aria-label="译轨 CuePatch">
      <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <path d="M5 6H31Q34 6 34 9V26Q34 29 31 29H17L10 34V29H5Q2 29 2 26V9Q2 6 5 6Z" fill="#6880ff" />
        <path d="M9 14H14M19 14H27M9 21H21" stroke="#fff" stroke-width="3" stroke-linecap="round" />
        <path d="M26 21H27" stroke="#83ffe0" stroke-width="3" stroke-linecap="round" />
      </svg>
      <b>译轨</b>
      <span>CuePatch</span>
    </div>
  )
}

export function highlight(before: string, after: string) {
  // Keep a continuous excerpt intact across line breaks. Otherwise the diff
  // can pair a repeated word with its earlier occurrence in deleted context.
  const at = before.replaceAll('\n', ' ').indexOf(after.replaceAll('\n', ' '))
  if (at >= 0 && after.length && after.length < before.length) {
    const end = at + after.length
    return {
      old: (
        <>
          {at > 0 && <del>{before.slice(0, at)}</del>}
          {before.slice(at, end)}
          {end < before.length && <del>{before.slice(end)}</del>}
        </>
      ),
      next: after,
    }
  }
  const compare = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(before + after)
    ? diffChars
    : diffWordsWithSpace
  const parts = compare(before, after, { maxEditLength: 160 })
  if (!before || !parts) return { old: before, next: after }
  return {
    old: parts
      .filter((p) => !p.added)
      .map((p, i) => (p.removed ? <del key={i}>{p.value}</del> : p.value)),
    next: parts
      .filter((p) => !p.removed)
      .map((p, i) => (p.added ? <ins key={i}>{p.value}</ins> : p.value)),
  }
}

const site = 'https://jie0801.github.io/CuePatch/'
const en = document.documentElement.lang === 'en'
export const isOnline = location.protocol === 'https:'
export const demoURL = site + (en ? 'en/' : '') + 'compare/'
export const repository = 'https://github.com/jie0801/CuePatch'
export function Language({ compare = false }: { compare?: boolean }) {
  if (!isOnline) return null
  const href = site + (en ? '' : 'en/') + (compare ? 'compare/' : '')
  return (
    <a class="locale-link" href={href} target="_blank" rel="noopener noreferrer">
      {en ? <span lang="zh-CN">中文</span> : 'English'}
    </a>
  )
}
export function CompareLink() {
  return (
    <a class="cp-link" href={isOnline ? demoURL : '#compare'} target="_blank" rel="noopener noreferrer">
      两份字幕对比
    </a>
  )
}
