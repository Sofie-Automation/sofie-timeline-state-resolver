// Loaded by threadedClass, see threadedclass.ts
module.exports = new Proxy({}, { get: (_target, name) => globalThis.__threadedClassSources?.[name] })
