import YAML from 'yaml'

/**
 * Set a nested scalar in YAML AST without re-stringifying unrelated structure.
 */
export function setDocumentPath(document: YAML.Document, path: string[], value: string): void {
  let map = path.length === 1 ? document.contents : document.getIn(path.slice(0, -1))

  if (!map || !YAML.isMap(map)) {
    const newMap = document.createNode({}) as YAML.YAMLMap
    if (path.length > 1)
      document.setIn(path.slice(0, -1), newMap)
    else
      document.contents = newMap as any
    map = newMap
  }

  const key = path[path.length - 1]
  const items = (map as YAML.YAMLMap).items
  const existingPair = items.find((item) => {
    if (!YAML.isPair(item))
      return false
    const itemKey = YAML.isScalar(item.key) ? item.key.value : item.key
    return itemKey === key
  })

  if (existingPair && YAML.isPair(existingPair)) {
    if (YAML.isScalar(existingPair.value)) {
      if (existingPair.value.value !== value)
        existingPair.value.value = value
    }
    else {
      existingPair.value = value
    }
    return
  }

  const keys = items
    .filter(item => YAML.isPair(item))
    .map((item) => {
      const pair = item as YAML.Pair
      return YAML.isScalar(pair.key) ? String(pair.key.value) : String(pair.key)
    })

  let index = 0
  for (; index < keys.length; index++) {
    if (keys[index].localeCompare(key) > 0)
      break
  }

  items.splice(index, 0, new YAML.Pair(key, value))
}
