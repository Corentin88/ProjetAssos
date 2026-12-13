import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { estLienAutorise, estLienInterne } from '../../lib/contentLinks'
import { isRichColor } from '../../lib/richText'
import type { RichMark, RichSegment } from '../../lib/richText'

const elements: Record<RichMark, 'strong' | 'em' | 'u' | 's' | 'sup' | 'sub'> = {
  bold: 'strong', italic: 'em', underline: 'u', strike: 's', sup: 'sup', sub: 'sub',
}

export function RichText({ segments, fallback }: { segments?: RichSegment[]; fallback?: string }) {
  if (!segments) return fallback
  const groups: { href?: string; content: ReactNode[] }[] = []
  for (const [index, segment] of segments.entries()) {
    let child: ReactNode = segment.text
    for (const mark of segment.marks ?? []) {
      const Element = elements[mark]
      if (Element) child = <Element>{child}</Element>
    }
    const href = segment.href && estLienAutorise(segment.href) ? segment.href : undefined
    const previous = groups[groups.length - 1]
    const color = segment.color && isRichColor(segment.color) ? segment.color : undefined
    const element = <span key={index} data-rich-color={color}>{child}</span>
    if (previous && previous.href === href) previous.content.push(element)
    else groups.push({ href, content: [element] })
  }
  return groups.map(({ href, content }, index) => {
    if (!href) return content
    if (estLienInterne(href)) return <Link key={index} to={href} className="rich-link">{content}</Link>
    return <a key={index} href={href} className="rich-link">{content}</a>
  })
}
