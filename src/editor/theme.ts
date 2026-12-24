import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { colorsOf } from '../palettes.ts'

function mono(paper: boolean) {
  const soft = paper ? '#5e5e5e' : '#9b9b9b'
  const mid = paper ? '#3a3a3a' : '#c9c9c9'
  return HighlightStyle.define([
    { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword, t.definitionKeyword], fontWeight: '700' },
    { tag: [t.function(t.definition(t.variableName)), t.definition(t.className), t.definition(t.typeName)], fontWeight: '700', textDecoration: 'underline', textUnderlineOffset: '3px' },
    { tag: [t.typeName, t.className, t.tagName, t.heading], fontWeight: '650' },
    { tag: [t.comment, t.meta, t.docComment], color: soft, fontStyle: 'italic' },
    { tag: [t.string, t.special(t.string), t.regexp, t.url, t.link], color: mid },
    { tag: [t.number, t.bool, t.null, t.atom], fontWeight: '600' },
    { tag: [t.punctuation, t.bracket, t.operator, t.derefOperator], color: soft },
    { tag: [t.attributeName, t.propertyName], color: mid },
    { tag: t.strong, fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: t.invalid, textDecoration: 'underline wavy' },
  ])
}

function colored(id: string, paper: boolean) {
  const c = colorsOf(id, paper)
  return HighlightStyle.define([
    { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword, t.definitionKeyword], color: c.magenta },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: c.blue },
    { tag: [t.typeName, t.className, t.namespace], color: c.yellow },
    { tag: [t.tagName, t.heading], color: c.red, fontWeight: '600' },
    { tag: [t.comment, t.meta, t.docComment], color: c.mute, fontStyle: 'italic' },
    { tag: [t.string, t.special(t.string), t.inserted], color: c.green },
    { tag: [t.regexp, t.escape, t.url, t.link, t.operator], color: c.cyan },
    { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.variableName)], color: c.yellow },
    { tag: [t.attributeName], color: c.yellow },
    { tag: [t.deleted, t.invalid], color: c.red },
    { tag: t.strong, fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
  ])
}

export function themeOf(id: string, paper: boolean, size: number): Extension {
  const c = colorsOf(id, paper)
  const plain = id === 'mono'
  const dim = (percent: number) => `color-mix(in srgb, ${c.foreground} ${percent}%, ${c.background})`
  const theme = EditorView.theme(
    {
      '&': { height: '100%', color: c.foreground, backgroundColor: c.background, fontSize: `${size}px` },
      '&.cm-focused': { outline: 'none' },
      '.cm-scroller': { fontFamily: "'JetBrains Mono Variable', ui-monospace, monospace", lineHeight: '1.6', fontVariantLigatures: 'none' },
      '.cm-content': { padding: '10px 0 40vh', caretColor: c.foreground },
      '.cm-cursor, .cm-dropCursor': { borderLeft: `2px solid ${c.foreground}` },
      '.cm-gutters': { backgroundColor: c.background, color: dim(42), border: '0' },
      '.cm-lineNumbers .cm-gutterElement': { padding: '0 14px 0 20px', minWidth: '52px' },
      '.cm-activeLineGutter': { backgroundColor: 'transparent', color: c.foreground, fontWeight: '700' },
      '.cm-activeLine': { backgroundColor: 'transparent', boxShadow: `inset 0 -1px ${dim(16)}, inset 0 1px ${dim(16)}` },
      '.cm-foldGutter .cm-gutterElement': { cursor: 'pointer' },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
        background: plain ? dim(30) : c.raise,
      },
      '.cm-content ::selection': { color: 'inherit', backgroundColor: 'transparent' },
      '.cm-selectionMatch': { backgroundColor: 'transparent', boxShadow: `inset 0 0 0 1px ${dim(45)}` },
      '.cm-searchMatch': { backgroundColor: 'transparent', boxShadow: `inset 0 0 0 1px ${c.foreground}` },
      '.cm-searchMatch-selected': { backgroundColor: c.foreground, color: c.background },
      '.cm-searchMatch-selected *': { color: `${c.background} !important` },
      '&.cm-focused .cm-matchingBracket': { backgroundColor: 'transparent', boxShadow: `inset 0 -2px ${c.foreground}` },
      '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent', textDecoration: 'underline wavy' },
      '.cm-foldPlaceholder': { background: 'transparent', border: `1px solid ${dim(40)}`, color: 'inherit', padding: '0 6px' },
      '.cm-trailingSpace': { backgroundImage: `repeating-linear-gradient(-45deg, ${dim(60)} 0 1px, transparent 1px 4px)`, backgroundColor: 'transparent' },
      '.cm-fat-cursor': { background: `${c.foreground} !important`, color: `${c.background} !important` },
      '&:not(.cm-focused) .cm-fat-cursor': { background: 'none !important', outline: `1px solid ${c.foreground} !important`, color: 'inherit !important' },
      '.cm-panels': { backgroundColor: c.background, color: c.foreground },
      '.cm-panels.cm-panels-bottom': { borderTop: `1px solid ${dim(22)}` },
      '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${dim(22)}` },
      '.cm-tooltip': { backgroundColor: c.background, color: c.foreground, border: `1.5px solid ${c.foreground}`, borderRadius: '10px', overflow: 'hidden' },
      '.cm-tooltip-autocomplete > ul': { fontFamily: 'inherit', maxHeight: '15em' },
      '.cm-tooltip-autocomplete > ul > li': { padding: '3px 12px !important', lineHeight: '1.5' },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: `${c.foreground} !important`, color: `${c.background} !important` },
      '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '700' },
      '.cm-completionDetail': { color: dim(60), fontStyle: 'normal' },
      'li[aria-selected] .cm-completionDetail': { color: 'inherit' },
      '.cm-lintRange-error': { backgroundImage: 'none', borderBottom: `2px solid ${plain ? c.foreground : c.red}` },
      '.cm-lintRange-warning': { backgroundImage: 'none', borderBottom: `2px dashed ${plain ? c.foreground : c.yellow}` },
      '.cm-lintRange-info, .cm-lintRange-hint': { backgroundImage: 'none', borderBottom: `1px dotted ${dim(70)}` },
      '.cm-diagnostic': { padding: '7px 12px', borderLeft: `4px solid ${c.foreground}`, whiteSpace: 'pre-wrap', maxWidth: '640px' },
      '.cm-diagnostic-error': { borderLeftColor: plain ? c.foreground : c.red },
      '.cm-diagnostic-warning': { borderLeftColor: plain ? dim(60) : c.yellow },
      '.cm-diagnostic-info, .cm-diagnostic-hint': { borderLeftColor: dim(40) },
      '.cm-panel.cm-panel-lint ul [aria-selected]': { backgroundColor: `${dim(16)} !important` },
      '.cm-note': { color: dim(55), fontStyle: 'normal', paddingLeft: '3ch', whiteSpace: 'pre' },
      '.cm-note.error': { color: plain ? c.foreground : c.red, fontWeight: '600' },
      '.cm-note.warning': { color: plain ? dim(75) : c.yellow },
      '.cm-todo': { backgroundColor: c.foreground, color: c.background, fontWeight: '700', padding: '0 3px' },
      '.cm-todo *': { color: `${c.background} !important` },
      '.cm-swatch': { display: 'inline-block', width: '0.8em', height: '0.8em', marginRight: '0.35em', border: `1px solid ${dim(60)}`, verticalAlign: '-0.05em' },
      '.cm-pair0, .cm-pair0 *': { color: `${plain ? c.foreground : c.yellow} !important`, fontWeight: plain ? '700' : 'inherit' },
      '.cm-pair1, .cm-pair1 *': { color: `${plain ? dim(72) : c.magenta} !important` },
      '.cm-pair2, .cm-pair2 *': { color: `${plain ? dim(50) : c.blue} !important` },
      '.cm-minimap-gutter': { backgroundColor: c.background, borderLeft: `1px solid ${dim(18)}` },
      '.cm-minimap-overlay': { background: `${c.foreground} !important`, opacity: '0.18' },
    },
    { dark: !paper || c.background !== '#ffffff' },
  )
  return [theme, syntaxHighlighting(plain ? mono(paper) : colored(id, paper))]
}
