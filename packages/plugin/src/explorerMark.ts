// The plugin's marks beside names in the file explorer, as rules of a stylesheet (`RuleSheet`).

/** A path as the value of an attribute selector. */
export function quotedPath(path: string): string {
  return `"${path.replace(/["\\]/g, '\\$&')}"`
}

/**
 * An icon behind a name. Its place is the name's own, kept free beside the text: following the text, it was cut off along
 * with a name too long for the explorer - on a phone most are (1.2.3).
 */
export function iconAfter(name: string, icon: string, colour: string): string {
  return [
    `${name}{position:relative;padding-inline-end:1.35em}`,
    `${name}::after{content:'';position:absolute;inset-inline-end:0;top:50%;transform:translateY(-50%);width:0.9em;height:0.9em;background-color:${colour};-webkit-mask-image:${icon};mask-image:${icon};-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat}`
  ].join('\n')
}
