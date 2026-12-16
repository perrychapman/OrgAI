/**
 * Test fixture only (editPptx.test.ts, pptxTemplate.test.ts): a deck laid out the way PowerPoint writes one. One slide
 * master (title, body, date, footer and slide-number placeholders, a `p:txStyles` with bullets and theme fonts), layouts
 * Title Slide (`title`), Title and Content (`obj`, no position of its own), Section Header (`secHead`), Two Content
 * (`twoObj`), Picture with Caption (`picTx`), Title Only (`titleOnly`) and Blank (`blank`), a theme with major / minor
 * fonts and accents, a notes master, two slides with rich notes, comments with an author, a thumbnail and docProps/app.xml
 * with slide titles. Never imported by product code.
 */
import JSZip from 'jszip'

export const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
export const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
export const PML = 'application/vnd.openxmlformats-officedocument.presentationml'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const NS = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`
const GRP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

export const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

const rel = (id: string, type: string, target: string, ext = false): string => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`
const RELS = (items: string[]): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`
const xfrm = (x: number, y: number, w: number, h: number): string => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`

const ph = (id: number, name: string, tag: string, geometry: string, prompt: string, extra = ''): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${tag}</p:nvPr></p:nvSpPr><p:spPr>${geometry}</p:spPr><p:txBody><a:bodyPr${extra}/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${prompt}</a:t></a:r></a:p></p:txBody></p:sp>`

const footers = (): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="20" name="Date Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="dt" sz="half" idx="10"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{11111111-1111-1111-1111-111111111111}" type="datetimeFigureOut"><a:rPr lang="en-US"/><a:t>1/1/2025</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>` +
  `<p:sp><p:nvSpPr><p:cNvPr id="21" name="Footer Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="ftr" sz="quarter" idx="11"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>` +
  `<p:sp><p:nvSpPr><p:cNvPr id="22" name="Slide Number Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="12"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{22222222-2222-2222-2222-222222222222}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`

const lvl = (n: number, marL: number, sz: number, bullet: string): string =>
  `<a:lvl${n}pPr marL="${marL}" indent="-228600" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="1000"/></a:spcBef><a:buFont typeface="Arial" panose="020B0604020202020204"/><a:buChar char="${bullet}"/><a:defRPr sz="${sz}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`

export const MASTER_TITLE = { x: 838200, y: 365125, w: 10515600, h: 1325563 }
export const MASTER_BODY = { x: 838200, y: 1825625, w: 10515600, h: 4351338 }

function masterXml(layoutCount: number): string {
  const title = ph(2, 'Title Placeholder 1', '<p:ph type="title"/>', xfrm(MASTER_TITLE.x, MASTER_TITLE.y, MASTER_TITLE.w, MASTER_TITLE.h), 'Click to edit Master title style', ' vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="ctr"')
  const body = ph(3, 'Text Placeholder 2', '<p:ph type="body" idx="1"/>', xfrm(MASTER_BODY.x, MASTER_BODY.y, MASTER_BODY.w, MASTER_BODY.h), 'Click to edit Master text styles', ' vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"')
  const ids = Array.from({ length: layoutCount }, (_l, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join('')
  const titleStyle = `<p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/><a:defRPr sz="4400" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle>`
  const bodyStyle = `<p:bodyStyle>${lvl(1, 228600, 2800, '•')}${lvl(2, 685800, 2400, '–')}${lvl(3, 1143000, 2000, '•')}</p:bodyStyle>`
  const otherStyle = '<p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:otherStyle>'
  return `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GRP}${title}${body}${footers()}<p:pic><p:nvPicPr><p:cNvPr id="30" name="Logo"/><p:cNvPicPr/><p:nvPr userDrawn="1"/></p:nvPicPr><p:blipFill><a:blip r:embed="rId99"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(11000000, 100000, 600000, 300000)}</p:spPr></p:pic></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${ids}</p:sldLayoutIdLst><p:txStyles>${titleStyle}${bodyStyle}${otherStyle}</p:txStyles></p:sldMaster>`
}

interface LayoutDef {
  name: string
  type?: string
  shapes: string
}

const LAYOUTS: LayoutDef[] = [
  {
    name: 'Title Slide',
    type: 'title',
    shapes:
      ph(2, 'Title 1', '<p:ph type="ctrTitle"/>', xfrm(1524000, 1122363, 9144000, 2387600), 'Click to edit Master title style', ' anchor="b"') +
      ph(3, 'Subtitle 2', '<p:ph type="subTitle" idx="1"/>', xfrm(1524000, 3602038, 9144000, 1655762), 'Click to edit Master subtitle style')
  },
  { name: 'Title and Content', type: 'obj', shapes: ph(2, 'Title 1', '<p:ph type="title"/>', '', 'Click to edit Master title style') + ph(3, 'Content Placeholder 2', '<p:ph idx="1"/>', '', 'Click to edit Master text styles') },
  {
    name: 'Section Header',
    type: 'secHead',
    shapes:
      ph(2, 'Title 1', '<p:ph type="title"/>', xfrm(831850, 1709738, 10515600, 2852737), 'Click to edit Master title style', ' anchor="b"') +
      ph(3, 'Text Placeholder 2', '<p:ph type="body" sz="quarter" idx="1"/>', xfrm(831850, 4589463, 10515600, 1500187), 'Click to edit Master text styles')
  },
  {
    name: 'Two Content',
    type: 'twoObj',
    shapes:
      ph(2, 'Title 1', '<p:ph type="title"/>', '', 'Click to edit Master title style') +
      ph(3, 'Content Placeholder 2', '<p:ph sz="half" idx="1"/>', xfrm(838200, 1825625, 5181600, 4351338), 'Click to edit Master text styles') +
      ph(4, 'Content Placeholder 3', '<p:ph sz="half" idx="2"/>', xfrm(6172200, 1825625, 5181600, 4351338), 'Click to edit Master text styles')
  },
  {
    name: 'Picture with Caption',
    type: 'picTx',
    shapes:
      ph(2, 'Title 1', '<p:ph type="title"/>', xfrm(839788, 457200, 3932237, 1600200), 'Click to edit Master title style', ' anchor="b"') +
      `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Picture Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="pic" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(5183188, 987425, 6172200, 4873625)}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>` +
      ph(4, 'Text Placeholder 3', '<p:ph type="body" sz="half" idx="2"/>', xfrm(839788, 2057400, 3932237, 3811588), 'Click to edit Master text styles')
  },
  { name: 'Title Only', type: 'titleOnly', shapes: ph(2, 'Title 1', '<p:ph type="title"/>', '', 'Click to edit Master title style') },
  { name: 'Blank', type: 'blank', shapes: '' }
]

export const LAYOUT_NAMES = LAYOUTS.map((l) => l.name)

function layoutXml(l: LayoutDef): string {
  return `${HEAD}<p:sldLayout ${NS}${l.type ? ` type="${l.type}"` : ''} preserve="1"><p:cSld name="${l.name}"><p:spTree>${GRP}${l.shapes}${footers()}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
}

export const THEME = `${HEAD}<a:theme xmlns:a="${A}" name="Corporate"><a:themeElements><a:clrScheme name="Corporate"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="C8102E"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Corporate"><a:majorFont><a:latin typeface="Georgia"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Verdana"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`

const NOTES_MASTER = `${HEAD}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GRP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(685800, 1143000, 5486400, 3086100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(685800, 4400550, 5486400, 3600450)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master text styles</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`

export interface RealDeckOptions {
  /** Add a second master (with its own copy of the layouts) used by no slide. */
  secondMaster?: boolean
  /** Leave the notes master (and the notes pages) out. */
  noNotes?: boolean
  /** Sections over the two slides. */
  sections?: boolean
  /** A custom show listing slide 2. */
  custShow?: boolean
  /** Drop these layout names (so that a kind has no layout). */
  dropLayouts?: string[]
  /** Extra parts. */
  extra?: Record<string, string | Buffer>
  /** The relationship from the master to this slide's rId (a master with a hyperlink to a slide). */
  masterLinksSlide2?: boolean
}

export const SLIDE_TEXTS = ['Secret Quarterly Review', 'Template Subtitle Text', 'Old Goals Heading', 'Old bullet about revenue']
export const OLD_NOTES = ['Old speaker note one', 'Old speaker note two']

/** The deck as bytes. Slide 1 uses Title Slide, slide 2 Title and Content (bullets, a picture, a link and notes). */
export async function buildRealDeck(o: RealDeckOptions = {}): Promise<Buffer> {
  const z = new JSZip()
  const D = new Date(Date.UTC(2020, 0, 1))
  const put = (name: string, data: string | Buffer): void => {
    z.file(name, data, { date: D, createFolders: false })
  }
  const layouts = LAYOUTS.filter((l) => !(o.dropLayouts ?? []).includes(l.name))
  const L = layouts.length
  const notes = !o.noNotes
  const slideNo = (name: string): number => layouts.findIndex((l) => l.name === name) + 1
  const masters = o.secondMaster ? 2 : 1
  // presentation
  const rid = { m1: 'rId1', m2: 'rId2', s1: 'rId3', s2: 'rId4', nm: 'rId5', theme: 'rId6', props: 'rId7', authors: 'rId8' }
  const sections = o.sections
    ? `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="Intro" id="{00000000-0000-0000-0000-000000000001}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section><p14:section name="Body" id="{00000000-0000-0000-0000-000000000002}"><p14:sldIdLst><p14:sldId id="257"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst>`
    : ''
  const cust = o.custShow ? `<p:custShowLst><p:custShow name="Board Cut" id="0"><p:sldLst><p:sld r:id="${rid.s2}"/></p:sldLst></p:custShow></p:custShowLst>` : ''
  put(
    'ppt/presentation.xml',
    `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${rid.m1}"/>${o.secondMaster ? `<p:sldMasterId id="2147483700" r:id="${rid.m2}"/>` : ''}</p:sldMasterIdLst>${notes ? `<p:notesMasterIdLst><p:notesMasterId r:id="${rid.nm}"/></p:notesMasterIdLst>` : ''}<p:sldIdLst><p:sldId id="256" r:id="${rid.s1}"/><p:sldId id="257" r:id="${rid.s2}"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>${cust}<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:defaultTextStyle>${sections}</p:presentation>`
  )
  put(
    'ppt/_rels/presentation.xml.rels',
    RELS([
      rel(rid.m1, 'slideMaster', 'slideMasters/slideMaster1.xml'),
      ...(o.secondMaster ? [rel(rid.m2, 'slideMaster', 'slideMasters/slideMaster2.xml')] : []),
      rel(rid.s1, 'slide', 'slides/slide1.xml'),
      rel(rid.s2, 'slide', 'slides/slide2.xml'),
      ...(notes ? [rel(rid.nm, 'notesMaster', 'notesMasters/notesMaster1.xml')] : []),
      rel(rid.theme, 'theme', 'theme/theme1.xml'),
      rel(rid.props, 'presProps', 'presProps.xml'),
      rel(rid.authors, 'commentAuthors', 'commentAuthors.xml')
    ])
  )
  put('ppt/presProps.xml', `${HEAD}<p:presentationPr ${NS}><p:showPr loop="0" showNarration="1"><p:present/><p:sldAll/></p:showPr></p:presentationPr>`)
  put('ppt/commentAuthors.xml', `${HEAD}<p:cmAuthorLst ${NS}><p:cmAuthor id="0" name="Jane Reviewer" initials="JR" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`)
  // masters and layouts
  for (let m = 1; m <= masters; m++) {
    put(`ppt/slideMasters/slideMaster${m}.xml`, masterXml(L))
    const base = m === 1 ? 0 : 100
    put(
      `ppt/slideMasters/_rels/slideMaster${m}.xml.rels`,
      RELS([...layouts.map((_l, i) => rel(`rId${i + 1}`, 'slideLayout', `../slideLayouts/slideLayout${base + i + 1}.xml`)), rel(`rId${L + 1}`, 'theme', `../theme/theme${m === 1 ? 1 : 3}.xml`), rel('rId99', 'image', '../media/logo.png'), ...(o.masterLinksSlide2 && m === 1 ? [rel('rId98', 'slide', '../slides/slide2.xml')] : [])])
    )
    layouts.forEach((l, i) => {
      put(`ppt/slideLayouts/slideLayout${base + i + 1}.xml`, layoutXml(l))
      put(`ppt/slideLayouts/_rels/slideLayout${base + i + 1}.xml.rels`, RELS([rel('rId1', 'slideMaster', `../slideMasters/slideMaster${m}.xml`)]))
    })
  }
  put('ppt/theme/theme1.xml', THEME)
  if (o.secondMaster) put('ppt/theme/theme3.xml', THEME)
  put('ppt/media/logo.png', PNG_1X1)
  // slides
  const slide1Layout = slideNo('Title Slide') || 1
  const slide2Layout = slideNo('Title and Content') || 1
  put(
    'ppt/slides/slide1.xml',
    `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${GRP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${SLIDE_TEXTS[0]}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Subtitle 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="subTitle" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${SLIDE_TEXTS[1]}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
  )
  put('ppt/slides/_rels/slide1.xml.rels', RELS([rel('rId1', 'slideLayout', `../slideLayouts/slideLayout${slide1Layout}.xml`), ...(notes ? [rel('rId2', 'notesSlide', '../notesSlides/notesSlide1.xml')] : [])]))
  put(
    'ppt/slides/slide2.xml',
    `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${GRP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${SLIDE_TEXTS[2]}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" dirty="0"><a:hlinkClick r:id="rId3"/></a:rPr><a:t>${SLIDE_TEXTS[3]}</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:nvPicPr><p:cNvPr id="4" name="Chart image" descr="Old chart"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId4"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(1000000, 1000000, 500000, 500000)}</p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
  )
  put(
    'ppt/slides/_rels/slide2.xml.rels',
    RELS([
      rel('rId1', 'slideLayout', `../slideLayouts/slideLayout${slide2Layout}.xml`),
      ...(notes ? [rel('rId2', 'notesSlide', '../notesSlides/notesSlide2.xml')] : []),
      rel('rId3', 'hyperlink', 'https://example.test/old', true),
      rel('rId4', 'image', '../media/oldchart.png'),
      rel('rId5', 'comments', '../comments/comment1.xml')
    ])
  )
  put('ppt/media/oldchart.png', Buffer.concat([PNG_1X1, Buffer.from('OLDCHARTMARKER')]))
  put('ppt/comments/comment1.xml', `${HEAD}<p:cmLst ${NS}><p:cm authorId="0" dt="2020-01-01T00:00:00.000" idx="1"><p:pos x="10" y="10"/><p:text>Old reviewer comment</p:text></p:cm></p:cmLst>`)
  if (notes) {
    const notesPage = (n: number, line1: string, line2: string): string =>
      `${HEAD}<p:notes ${NS}><p:cSld><p:spTree>${GRP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="just"><a:lnSpc><a:spcPct val="120000"/></a:lnSpc></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="1" dirty="0"><a:solidFill><a:srgbClr val="1F3864"/></a:solidFill><a:latin typeface="Georgia"/><a:hlinkClick r:id="rId9"/></a:rPr><a:t>${line1}</a:t></a:r></a:p><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${line2}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="4" name="Slide Number Placeholder 3"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="5"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{33333333-3333-3333-3333-333333333333}" type="slidenum"><a:rPr lang="en-US"/><a:t>${n}</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`
    put('ppt/notesSlides/notesSlide1.xml', notesPage(1, 'Intro note', 'about the opening'))
    put('ppt/notesSlides/notesSlide2.xml', notesPage(2, OLD_NOTES[0], OLD_NOTES[1]))
    for (const n of [1, 2]) {
      put(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, RELS([rel('rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'), rel('rId2', 'slide', `../slides/slide${n}.xml`), rel('rId9', 'hyperlink', 'https://example.test/note', true)]))
    }
    put('ppt/notesMasters/notesMaster1.xml', NOTES_MASTER)
    put('ppt/notesMasters/_rels/notesMaster1.xml.rels', RELS([rel('rId1', 'theme', '../theme/theme2.xml')]))
    put('ppt/theme/theme2.xml', THEME)
  }
  // docProps and package
  put('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Template deck</dc:title><dc:creator>Jane Author</dc:creator></cp:coreProperties>`)
  put(
    'docProps/app.xml',
    `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><TotalTime>0</TotalTime><Words>20</Words><Application>Microsoft Office PowerPoint</Application><PresentationFormat>Widescreen</PresentationFormat><Paragraphs>4</Paragraphs><Slides>2</Slides><Notes>2</Notes><HiddenSlides>1</HiddenSlides><MMClips>0</MMClips><ScaleCrop>false</ScaleCrop><HeadingPairs><vt:vector size="6" baseType="variant"><vt:variant><vt:lpstr>Fonts Used</vt:lpstr></vt:variant><vt:variant><vt:i4>2</vt:i4></vt:variant><vt:variant><vt:lpstr>Theme</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4></vt:variant><vt:variant><vt:lpstr>Slide Titles</vt:lpstr></vt:variant><vt:variant><vt:i4>2</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size="5" baseType="lpstr"><vt:lpstr>Georgia</vt:lpstr><vt:lpstr>Verdana</vt:lpstr><vt:lpstr>Corporate</vt:lpstr><vt:lpstr>${SLIDE_TEXTS[0]}</vt:lpstr><vt:lpstr>${SLIDE_TEXTS[2]}</vt:lpstr></vt:vector></TitlesOfParts><Company>Acme Corp</Company><AppVersion>16.0000</AppVersion></Properties>`
  )
  put('docProps/thumbnail.jpeg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0THUMBNAILOFOLDSLIDE', 'latin1')]))
  for (const [name, data] of Object.entries(o.extra ?? {})) put(name, data)
  put(
    '_rels/.rels',
    RELS([rel('rId1', 'officeDocument', 'ppt/presentation.xml'), `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`, rel('rId3', 'extended-properties', 'docProps/app.xml'), `<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/>`])
  )
  const ov = (part: string, ct: string): string => `<Override PartName="/${part}" ContentType="${ct}"/>`
  const types =
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>` +
    ov('ppt/presentation.xml', `${PML}.presentation.main+xml`) +
    ov('ppt/presProps.xml', `${PML}.presProps+xml`) +
    ov('ppt/commentAuthors.xml', `${PML}.commentAuthors+xml`) +
    ov('ppt/comments/comment1.xml', `${PML}.comments+xml`) +
    Array.from({ length: masters }, (_m, i) => ov(`ppt/slideMasters/slideMaster${i + 1}.xml`, `${PML}.slideMaster+xml`)).join('') +
    Array.from({ length: masters }, (_m, mi) => layouts.map((_l, i) => ov(`ppt/slideLayouts/slideLayout${mi * 100 + i + 1}.xml`, `${PML}.slideLayout+xml`)).join('')).join('') +
    ov('ppt/slides/slide1.xml', `${PML}.slide+xml`) +
    ov('ppt/slides/slide2.xml', `${PML}.slide+xml`) +
    (notes ? ov('ppt/notesSlides/notesSlide1.xml', `${PML}.notesSlide+xml`) + ov('ppt/notesSlides/notesSlide2.xml', `${PML}.notesSlide+xml`) + ov('ppt/notesMasters/notesMaster1.xml', `${PML}.notesMaster+xml`) + ov('ppt/theme/theme2.xml', 'application/vnd.openxmlformats-officedocument.theme+xml') : '') +
    ov('ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml') +
    (o.secondMaster ? ov('ppt/theme/theme3.xml', 'application/vnd.openxmlformats-officedocument.theme+xml') : '') +
    ov('docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml') +
    ov('docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml') +
    '</Types>'
  const ordered = new JSZip()
  ordered.file('[Content_Types].xml', types, { date: D, createFolders: false })
  for (const name of Object.keys(z.files)) ordered.file(name, await (z.file(name) as JSZip.JSZipObject).async('nodebuffer'), { date: D, createFolders: false })
  return ordered.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
