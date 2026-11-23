// Test setup acknowledgement only. This wraps in-process app.inject, never the
// HTTP listener or production app. Raw HTTP contract tests deliberately bypass it.
export function withReviewedAutomationFixtureWrites(app){
 const inject=app.inject.bind(app);
 app.inject=(options,...rest)=>{
  if(options&&typeof options==='object'&&String(options.method).toUpperCase()==='PATCH'&&/^\/v1\/agency\/automation-rules\/[^/?]+$/.test(options.url??'')&&options.payload&&typeof options.payload==='object'&&!Array.isArray(options.payload)&&!Object.hasOwn(options.payload,'configurationReview')){
   const match=/^"([1-9][0-9]*)"$/.exec(options.headers?.['if-match']??''),version=Number(match?.[1]);
   if(Number.isSafeInteger(version)&&version<=2147483647)options={...options,payload:{...options.payload,configurationReview:{version,acknowledged:true}}};
  }
  return inject(options,...rest);
 };
 return app;
}
