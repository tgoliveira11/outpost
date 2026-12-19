import test from 'node:test'
import assert from 'node:assert/strict'
import {fields,projectName,operations} from '../app/admin/projects/input.ts'
test('reserved project IDs never become production secret prefixes',()=>{
 for(const id of ['showcase','outpost-showcase','mlkem','a_b','../x','Admin'])assert.equal(projectName.safeParse(id).success,false)
 assert.equal(projectName.parse('outpost-showcase-v2'),'outpost-showcase-v2')
 assert.equal(operations.safeParse('read').success,false)
})
test('project input binds only intended fields and exact https origins',()=>{
 const f=new FormData()
 f.set('keyId','untrusted')
 for(const value of ['http://a.example','https://evil@a.example','https://a.example/path','https://a.example?query']){
   f.set('origin',value)
   assert.throws(()=>fields('create',f))
 }
 f.set('origin','https://a.example/')
 assert.deepEqual(fields('create',f),{origin:'https://a.example'})
 f.set('limit','10001')
 f.set('stream','account')
 assert.throws(()=>fields('settings',f))
 f.set('limit','30')
 assert.deepEqual(fields('settings',f).streams,['account'])
 f.append('stream','unsupported')
 assert.throws(()=>fields('settings',f))
 f.set('domain','*.example.com')
 assert.throws(()=>fields('domain',f))
})
