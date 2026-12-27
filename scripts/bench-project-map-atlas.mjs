// Offline packet scoring on a separately obtained public reference set.
// Read only the pinned public checkout and question set. Never execute the
// reference repository or upload code, questions, answers or model prompts.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve, join, isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'
import { lexical } from './lib/map-bench/benchmark.mjs'

const { values } = parseArgs({ options: {
  repo:{type:'string'}, questions:{type:'string'}, output:{type:'string'}, 'tokenizer-path':{type:'string'},
  'yaml-path':{type:'string'}
}})
if (!values.repo || !values.questions || !values.output) throw new Error('Supply --repo, --questions and --output.')
const root = fileURLToPath(new URL('../',import.meta.url))
const raw = readFileSync(values.questions)
const digest = createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex')
if (digest !== '147bc018447284f45178ca286f03e4d165731c2b') throw new Error('Use the pinned Atlas pytest 8.2.0 question file with original line endings.')
const require = createRequire(import.meta.url)
for (const value of [values['yaml-path'],values['tokenizer-path']]) if (value && !isAbsolute(value)) throw new Error('Use absolute package paths.')
const yaml = require(values['yaml-path'] ?? 'js-yaml')
const {questions,repo} = yaml.load(raw.toString('utf8'),{schema:yaml.FAILSAFE_SCHEMA})
if (repo.rev!=='8.2.0'||questions.length!==20) throw new Error('Unexpected question set')
const j = createJiti(import.meta.url,{ fsCache:false,alias:{'@shared':join(root,'src/shared')} })
const {ProjectIndex}=j(join(root,'src/main/projectMap/index.ts'))
const {openCodeSources}=j(join(root,'src/main/projectMap/sources.ts'))
const encoding = values['tokenizer-path'] && require(values['tokenizer-path']).getEncoding('o200k_base')
const ctx = {project:{id:'atlas-study',kind:'code',path:resolve(values.repo)},run:{kind:'work',projectId:'atlas-study'}}
const open = async () => {
  const source=await openCodeSources(ctx,()=>true)
  if (!source) throw new Error('Code sources unavailable')
  return {...source,info:id=>({ title:id,kind:/\.(mdx?|rst)$/i.test(id)?'document':'code' })}
}
const corpus = Object.create(null)
const snapshot=await open()
const listing=await snapshot.list()
for (const file of listing.files) {
  const item=await snapshot.read(file)
  if (item) corpus[file]=item.text
}
if (!Object.hasOwn(corpus,'src/_pytest/config/__init__.py')) throw new Error('Missing the expected source tree')
const index=new ProjectIndex(), rows=[]
for (const c of questions) {
  const request = { query:c.question.trim(),budget:5400 }
  const time=performance.now()
  const answer=await index.query(open,request)
  const mapTime=performance.now()-time
  const map=JSON.parse(answer.text)
  const start=performance.now()
  const hits=lexical(corpus,request.query,request.budget)
  const lexicalTime=performance.now()-start
  // Use only paths and visible source lines for matching. Never consult
  // expected answers when choosing a path, a search term or a budget.
  for (const [method,result,visible,elapsedMs] of [
    ['map',map,map.results.flatMap(r=>[r.file,...(r.lines??[]),...(r.defines??[])]),mapTime],
    ['lexical',hits,hits.flatMap(h=>[h.file,h.text]),lexicalTime]
  ]) {
    const paths=method==='map'?map.results.map(r=>r.file):[...new Set(hits.map(r=>r.file))]
    const score = list => {
      const found = c.expect.filter(e=>list.some(line=>line.includes(e))).length
      return {found,total:c.expect.length,covered:c.match==='any'?found>0:found===c.expect.length}
    }
    const traffic = JSON.stringify(request)+JSON.stringify(result)
    const firstFive=paths.slice(0,5)
    rows.push({id:c.id,method,elapsedMs,bytes:Buffer.byteLength(traffic),tokens:encoding?.encode(traffic).length,
      ...(method==='map'?{partial:answer.partial,parsed:answer.parsed,indexed:answer.indexed}:{}),
      packet:score(visible),firstFive:score(firstFive.flatMap(f=>[f,corpus[f]??''])),
      additionalBytes:firstFive.reduce((n,f)=>n+Buffer.byteLength(corpus[f]??''),0)})
  }
}
const report={methodology:'Case-sensitive answer key coverage of retrieved text only. No agent answers scored.',
  questionsBlob:digest,repo:repo.url,tag:repo.rev,listed:listing.files.length,readable:Object.keys(corpus).length,
  partial:listing.partial,budgetChars:5400,encoder:encoding?'o200k_base':undefined,rows}
mkdirSync(values.output,{recursive:true})
writeFileSync(join(values.output,'atlas-coverage.json'),JSON.stringify(report,null,2)+'\n')
for (const method of ['map','lexical']) {
  const a=rows.filter(r=>r.method===method)
  console.log({method,listed:report.listed,readable:report.readable,covered:a.filter(r=>r.packet.covered).length,
    total:a.length,afterFive:a.filter(r=>r.firstFive.covered).length,tokens:encoding?a.reduce((n,r)=>n+r.tokens,0):undefined,
    bytes:a.reduce((n,r)=>n+r.bytes,0),partial:a.filter(r=>r.partial).length})
}
