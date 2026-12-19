// Local assembly of the application's gate notice. This carries no CI attestation.
export function notice(source, commit, locale) {
  if (!Object.hasOwn(source.locales,locale)) throw Error('Unknown locale')
  return {format:'outpost-static-1',id:source.id,version:source.version,locale,
    commit,compiler:'0.6.0',variables:source.variables,...source.locales[locale]}
}
