export function selectApiTestFiles(testFileNames, selectedTestFile, selectedTestFiles) {
  if (!Array.isArray(testFileNames) || testFileNames.some((name) => typeof name !== 'string')) {
    throw new TypeError('Available API test file names must be strings.');
  }
  if (selectedTestFiles !== undefined && selectedTestFiles !== '') {
    if (selectedTestFile !== undefined && selectedTestFile !== '') throw new TypeError('Choose one API file selection mode.');
    if (typeof selectedTestFiles !== 'string') throw new TypeError('OCS_TEST_FILES must be a JSON array of known API test basenames.');
    let names;try { names=JSON.parse(selectedTestFiles); } catch { throw new TypeError('OCS_TEST_FILES must be a JSON array of known API test basenames.'); }
    if (!Array.isArray(names) || names.length<1 || names.length>testFileNames.length || new Set(names).size!==names.length) throw new TypeError('OCS_TEST_FILES must select distinct available API files.');
    if (names.some(name=>typeof name!=='string'||!name)) throw new TypeError('OCS_TEST_FILES members must be test basenames.');
    return names.map(name=>selectApiTestFiles(testFileNames,name)[0]);
  }
  if (selectedTestFile === undefined || selectedTestFile === '') return [...testFileNames];
  if (typeof selectedTestFile !== 'string' || selectedTestFile !== selectedTestFile.trim() || !/^[a-z0-9][a-z0-9.-]*\.test\.js$/i.test(selectedTestFile)) {
    throw new TypeError('OCS_TEST_FILE must be one API test file name.');
  }
  const matches = testFileNames.filter((name) => name === selectedTestFile);
  if (matches.length !== 1) throw new Error('OCS_TEST_FILE does not name one available API test file.');
  return matches;
}
