import { describe, expect, it } from 'vitest'
import { checkFields, deliveryIntent, deliveryNote, expectsUserUpdate, isFollowupDecision, replacesTask } from './deliveryIntent'
import { reviewHandoff } from './specialistReview'

describe('structured delivery requirements',()=>{
  it('preserves an explicit bare object request without imposing it on mixed formats',()=>{
    for (const prompt of ['Return only one bare JSON object.', 'Provide only a raw JSON object.', 'Output a JSON object only.']) {
      const format=deliveryIntent(prompt)
      expect(format?.objectOnly).toBe(true)
      expect(deliveryNote(format!)).toContain('without commentary or code fences')
    }
    for (const prompt of ['Return a JSON object and explain it.', 'Provide only one JSON object then describe it.',
      'Do not return only a JSON object.', 'Read a file containing a bare JSON object.',
      'Return a raw JSON object followed by an explanation.', 'Give a bare JSON object and a table.',
      'Return one JSON object only, then explain your reasoning in prose.'])
      expect(deliveryIntent(prompt)?.objectOnly).toBeFalsy()
  })
  it('limits continuity to the user’s own promise and a matching follow-up, never an outside wait',()=>{
    for (const request of [
      'I will send the definition after your initial reply.',
      'I’ll confirm requirements in a follow-up.',
      'Use the number we provide next.',
      'Please wait for our next message.'
    ]) expect(expectsUserUpdate(request)).toBe(true)
    for (const request of [
      'The user guide says the client will send a new file next week.',
      'I will send the deliverable to the vendor tomorrow.',
      'I will send the report to the client in a follow-up email.',
      'I will send the agenda in a follow-up meeting.',
      'We will provide the notes to the committee in a follow-up.',
      'Do not wait for my next message.',
      'Research a pending decision.',
      'Fill the next calendar entry.'
    ]) expect(expectsUserUpdate(request)).toBe(false)
    expect(isFollowupDecision('We confirm the amended schedule.')).toBe(true)
    expect(isFollowupDecision('Use the second method instead.')).toBe(true)
    expect(isFollowupDecision('The owner confirms the second option.')).toBe(true)
    expect(isFollowupDecision('Proceed as planned.')).toBe(true)
    for (const fresh of ['Update the README to document installation.', 'Use Python to summarize the log.',
      'Confirm availability.', 'Change the image size.', 'Keep this version in the archive.', 'Can you explain the decision?'])
      expect(isFollowupDecision(fresh)).toBe(false)
    for (const command of ['Stop now','No thanks','Cancel that.','Pause for now.','Unrelated question: what is current?'])
      expect(isFollowupDecision(command)).toBe(false)
    expect(replacesTask('Start over, use a new project.')).toBe(true)
  })

  it('keeps JSON source material distinct from instructions for the final answer',()=>{
    for (const text of [
      'Explain this JSON response in prose.',
      'Read this JSON object and give me a short written summary.',
      'Please summarize this JSON object.',
      'Give me an explanation of the JSON response.',
      'Use this JSON object as a source. Return a short paragraph.'
    ]) expect(deliveryIntent(text)).toBeUndefined()
    const original=deliveryIntent('Output a JSON object. Required keys: top, bottom.')
    expect(original?.count).toBe(2)
    expect(deliveryIntent('Please give the answer as a Markdown table.',original)).toBeUndefined()
    expect(deliveryIntent('Return plain text instead.',original)).toBeUndefined()
    expect(deliveryIntent('The source spreadsheet changed.',original)).toBe(original)
  })

  it('separates per-worker formats from an explicitly combined answer, keeping individual reports when requested',()=>{
    const request='Each specialist returns JSON keyed by its part.'
    const intent=deliveryIntent(request+' Merge all three keys into a single JSON object. Required keys: Left, Middle, Right.')!
    expect(intent.combineSections).toBe(true)
    expect(deliveryNote(intent)).toMatch(/all 3 requested fields.*one final JSON object.*unless requested/)
    expect(deliveryNote(intent)).not.toMatch(/Left|Middle|Right/)
    const withAppendix=deliveryIntent(request+' Put the final answer in one object and append the source reports separately.')!
    expect(deliveryNote(withAppendix)).toContain('unless requested')
    expect(deliveryIntent(request+' For the final answer give one object per team.')?.combineSections).toBeFalsy()
    expect(deliveryIntent('Do not merge the PR.',intent)).toBe(intent)
    expect(deliveryIntent('Never combine the two projects.',intent)).toBe(intent)
    for(const negative of ['Do not merge the reports into a single JSON object.',
      'Give me separate JSON objects instead.',
      'Never combine them.', 'Keep the reports separate.', 'Show the results separately.',
      'Use two fields. Return individual JSON objects.', 'Please avoid merging the reports.']) {
      expect(deliveryIntent(request+' '+negative)).toBeUndefined()
      expect(deliveryIntent(negative,intent)).toBeUndefined()
    }
    expect(deliveryIntent('Return all three keys together in one JSON object.')?.combineSections).toBeFalsy()
    expect(deliveryIntent('Return a table instead.',intent)).toBeUndefined()
  })

  it('uses a complete typed declaration after a colon and requires distinct matching review sections',()=>{
    const spec=deliveryIntent('Use two independent reviewers, one per section. Each reviewer must return JSON keyed by its section. Required keys: origin is a string; visits is an integer; stops is an array.')!
    expect(spec.count).toBe(3)
    expect(spec.namedSections).toBe(true)
    expect(checkFields(spec,{origin:'A'},true)).toBeUndefined()
    const a={version:'s1.1',worker:'a',result:'{"origin":"A"}',current:true}
    const b={version:'s2.1',worker:'b',result:'{"origin":"A"}',current:true}
    const summary='{"origin":"A","visits":4,"stops":[]}'
    for(const result of [b.result,'{"unrelated":4}','{"visits":"4"}','no object']){
      expect(reviewHandoff(summary,[a,{...b,result}],2,spec).gap).toContain('separate sections')
    }
    expect(reviewHandoff(summary,[{...a,result:'{"origin":"A","visits":4}'},b],2,spec).gap).toBeUndefined()
    expect(reviewHandoff(summary,[a,{...b,result:'{"visits":4}'}],2,spec).gap).toBeUndefined()
    expect(reviewHandoff(summary,[a,{...b,worker:'a',result:'{"visits":4}'}],2,spec).gap).toContain('reviewers')
  })

  it('tracks explicit field counts and declared types without copying input data',()=>{
    const instructions = 'Return all three fields in one JSON object. Required keys and types. RouteCode is a string. visits is an integer. stops is an ordered array.'
    const intent = deliveryIntent(instructions)!
    expect(intent.count).toBe(3)
    expect(intent.types.size).toBe(3)
    expect(checkFields(intent,{RouteCode:'AX',stops:['A'],visits:1},false)).toBeUndefined()
    expect(checkFields(intent,{routeCode:'A',visits:4,stops:['A']},false)).toBe('missing')
    expect(checkFields(intent,{RouteCode:'A',visits:4.5,stops:[]},false)).toBe('type')
    expect(checkFields(intent,{RouteCode:'A',visits:4,stops:{}},false)).toBe('type')
    expect(checkFields(intent,{stops:[]},true)).toBeUndefined()
    expect(checkFields(intent,{other:[]},true)).toBe('unrecognized')
    expect(deliveryNote(intent)).toContain('all 3 requested fields')
    expect(JSON.stringify([...intent.types])).not.toContain('RouteCode')
    expect(deliveryNote(intent)).not.toMatch(/RouteCode|visits|stops/)
  })

  it('keeps a format on a factual follow-up and discards it when the user replaces the format',()=>{
    const intent=deliveryIntent('Output a JSON object using these keys: total, reason, participants.')!
    expect(intent.count).toBe(3)
    expect(deliveryIntent('The decision now covers the earlier interval.',intent)).toBe(intent)
    expect(deliveryIntent('Use prose instead.',intent)).toBeUndefined()
    expect(deliveryIntent('Return exactly 2 fields in your JSON output.',intent)?.count).toBe(2)
    expect(deliveryIntent('Please do not return JSON.',intent)).toBeUndefined()
  })

  it('does not infer a required reply shape from source records or a conditional example',()=>{
    expect(deliveryIntent('Read the JSON file to identify which page changed.')).toBeUndefined()
    expect(deliveryIntent('Use this JSON as input. Explain the meaning in prose. {"user":"example"}')).toBeUndefined()
    const spec=deliveryIntent('Give me a JSON object. The source contains ten private labels.')!
    expect(spec.types.size).toBe(0)
    expect(spec.count).toBeUndefined()
    expect(reviewHandoff('{"result":"ok"}',[],undefined,spec).gap).toBeUndefined()
  })

  it('honors the top level without mistaking nested fields for extra required values',()=>{
    const intent=deliveryIntent('Required JSON fields. metadata is {"label":string,"size":integer}. amount is a number. ok is a boolean.')!
    expect(intent.count).toBe(3)
    expect(checkFields(intent,{metadata:{},amount:2.5,ok:true},false)).toBeUndefined()
    expect(checkFields(intent,{metadata:null,amount:2.5,ok:true},false)).toBe('type')
    expect(reviewHandoff('{"amount":21}',[],undefined,intent).gap).toContain('fewer fields')
    expect(reviewHandoff('{"amount":21,"metadata":"x","ok":false}',[],undefined,intent).gap).toContain('different type')
    expect(reviewHandoff('Reviewed the calculation.',[],undefined,intent).gap).toBeUndefined()
  })

  it('ignores ambiguous inferred keys and limits field detection to short declarations',()=>{
    const spec=deliveryIntent('Return exactly 5 fields in JSON. Output keys: a,b,c.')!
    expect(spec.types.size).toBe(0)
    expect(spec.count).toBe(5)
    expect(deliveryIntent('Choose the JSON response. Include 50 fields.')?.count).toBeUndefined()
    expect(deliveryIntent('Send a JSON response. ' + 'x'.repeat(16000) + ' Output keys: a,b.')?.types.size).toBe(0)
  })
})
