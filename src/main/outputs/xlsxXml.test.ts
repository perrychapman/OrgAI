import { describe, expect, it } from 'vitest'
import { EditRefusal } from './editCommon'
import { applySplices, attrVal, attrsOf, attrsFromTag, escAttr, escText, kidNamed, kidsOf, rootOf, scanChildren, tagString, withAttr, withAttrAfter, withoutAttr } from './xlsxXml'

describe('scanChildren', () => {
  const xml = '<?xml version="1.0"?>\n<a:root xmlns:a="u"><a:x p="1"/><!-- <y/> --><a:y q=\'2 > 1\'>t<a:z>deep</a:z><![CDATA[</a:y>]]></a:y><a:w></a:w></a:root>'

  it('finds the direct children with offsets, skipping comments, CDATA and deeper elements', () => {
    const root = rootOf(xml)
    expect(root.name).toBe('root')
    expect(root.prefix).toBe('a')
    const kids = kidsOf(xml, root)
    expect(kids.map((k) => k.name)).toEqual(['x', 'y', 'w'])
    expect(xml.slice(kids[0].start, kids[0].end)).toBe('<a:x p="1"/>')
    expect(xml.slice(kids[1].start, kids[1].end)).toBe('<a:y q=\'2 > 1\'>t<a:z>deep</a:z><![CDATA[</a:y>]]></a:y>')
    expect(xml.slice(kids[1].openEnd, kids[1].closeStart)).toBe('t<a:z>deep</a:z><![CDATA[</a:y>]]>')
    expect(kids[0].selfClose).toBe(true)
    expect(kids[2].selfClose).toBe(false)
    expect(kidNamed(xml, root, 'w')?.name).toBe('w')
    expect(kidNamed(xml, root, 'nope')).toBeUndefined()
  })

  it('reads attributes in order, decoded, from either quote style', () => {
    const root = rootOf(xml)
    const y = kidsOf(xml, root)[1]
    const a = attrsOf(xml, y)
    expect(a).toEqual([{ name: 'q', raw: '2 > 1' }])
    expect(attrVal(attrsFromTag('<c r="A1" s="3" t="s">'), 's')).toBe('3')
    expect(attrVal([{ name: 'v', raw: 'a&amp;b&quot;' }], 'v')).toBe('a&b"')
    expect(attrsFromTag("<c n='say \"hi\"'/>")).toEqual([{ name: 'n', raw: 'say &quot;hi&quot;' }])
  })

  it('refuses text that is not balanced', () => {
    expect(() => scanChildren('<a><b></a>', 0, 10)).toThrow(EditRefusal)
    expect(() => rootOf('<a/><b/>')).toThrow(EditRefusal)
  })

  it('skips a byte order mark', () => {
    expect(rootOf('﻿<a/>').name).toBe('a')
  })
})

describe('writing helpers', () => {
  it('escapes text and attributes, including a carriage return', () => {
    expect(escText('a<b>&"\r')).toBe('a&lt;b&gt;&amp;"&#13;')
    expect(escAttr('a"b\n\t')).toBe('a&quot;b&#10;&#9;')
  })

  it('sets, adds and removes attributes in place and orders a new one after another', () => {
    const a = attrsFromTag('<c r="A1" t="s">')
    expect(tagString('c', withAttr(a, 't', 'b'), false)).toBe('<c r="A1" t="b">')
    expect(tagString('c', withAttr(a, 'x', '1'), true)).toBe('<c r="A1" t="s" x="1"/>')
    expect(tagString('c', withAttrAfter(a, 's', '2', 'r'), false)).toBe('<c r="A1" s="2" t="s">')
    expect(tagString('c', withAttrAfter(a, 's', '2', 'r').map((x) => x), false)).toBe('<c r="A1" s="2" t="s">')
    expect(tagString('c', withoutAttr(a, 't'), false)).toBe('<c r="A1">')
    expect(withAttr(a, 'k', 'a"b')[2].raw).toBe('a&quot;b')
  })

  it('applies splices in any order and refuses overlaps', () => {
    expect(applySplices('0123456789', [{ start: 6, end: 8, text: 'X' }, { start: 1, end: 3, text: '' }, { start: 9, end: 9, text: '!' }])).toBe('0345X8!9')
    expect(() => applySplices('0123456789', [{ start: 1, end: 5, text: '' }, { start: 3, end: 6, text: '' }])).toThrow(EditRefusal)
  })
})
