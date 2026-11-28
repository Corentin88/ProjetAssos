import { Newspaper } from 'lucide-react'

export function NeutralArticleVisual({ className }: { className: string }) {
  return (
    <div aria-hidden="true" className={`grid place-items-center bg-leaf-pale text-forest ${className}`}>
      <Newspaper className="size-1/3 max-h-14 max-w-14" />
    </div>
  )
}
