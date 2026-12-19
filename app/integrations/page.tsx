'use client'

import React from 'react'
import { PlugZap } from 'lucide-react'

export default function IntegrationsPage() {
  return (
    <div className="space-y-8 w-full max-w-7xl mx-auto pb-16 animate-fadeIn">
      <section className="rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111317] p-8 text-center shadow-xs">
        <PlugZap className="mx-auto mb-4 h-8 w-8 text-zinc-400" aria-hidden="true" />
        <h1 className="text-xl font-black text-zinc-950 dark:text-white">Integraciones</h1>
        <p className="mx-auto mt-2 max-w-lg text-sm text-zinc-500 dark:text-zinc-400">
          Las conexiones externas no están disponibles por ahora. La agenda web y los enlaces de contacto siguen funcionando.
        </p>
      </section>
    </div>
  )
}
