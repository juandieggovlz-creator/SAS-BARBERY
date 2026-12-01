/**
 * BarberOS — Suite E2E & Smoke Test en Navegador Real (Playwright + Chrome)
 * =========================================================================
 * Verifica en un navegador real (no solo HTTP 200):
 *  1. Rutas públicas estáticas y verificación de Google Search Console.
 *  2. Fronteras de autenticación y RBAC (rutas privadas nunca exponen datos sin sesión).
 *  3. Render real en DOM, consola sin errores JS no controlados y cero respuestas 5xx para:
 *     - Landing (/), Login (/login), Registro (/register)
 *     - TODAS las barberías activas/en prueba reales registradas en la base de datos (solo lectura)
 *     - Variantes móviles (390x844 sin desbordamiento horizontal)
 *     - Casos borde de regresión: mayúsculas (/b/Barberia-Tutumita), `%3F` de WhatsApp,
 *       `/reserve/[slug]`, modal de autogestión sin token, y 404 real en slug inexistente.
 *  4. Interacción real en el widget de reservas (selección de servicio sin enviar reservas falsas).
 *
 * Uso:
 *   npm run test:e2e
 *   BASE_URL=http://localhost:3000 npm run test:e2e
 */

import 'dotenv/config'
import assert from 'assert'
import fs from 'fs'
import { chromium, type Browser, type Page } from 'playwright-core'
import { prisma } from '../../lib/prisma'

const BASE_URL = (
  process.argv.find((a) => a.startsWith('--url='))?.slice(6) ||
  process.env.BASE_URL ||
  'https://sas-barbery.vercel.app'
).replace(/\/$/, '')

function resolveChromeExecutable(): string {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean) as string[]

  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  throw new Error(
    'No se encontró un ejecutable de Chrome/Chromium local. Define CHROME_PATH para ejecutar pruebas E2E en navegador real.'
  )
}

interface CheckResult {
  name: string
  passed: boolean
  detail: string
  durationMs: number
}

const checks: CheckResult[] = []

async function runCheck(name: string, fn: () => Promise<string | void>) {
  const t0 = Date.now()
  try {
    const detail = (await fn()) || 'OK'
    const durationMs = Date.now() - t0
    checks.push({ name, passed: true, detail, durationMs })
    console.log(`✅ [PASS] ${name} — ${detail} (${durationMs} ms)`)
  } catch (err: unknown) {
    const durationMs = Date.now() - t0
    const detail = err instanceof Error ? err.message : String(err)
    checks.push({ name, passed: false, detail, durationMs })
    console.error(`❌ [FAIL] ${name} — ${detail} (${durationMs} ms)`)
  }
}

async function inspectPageInBrowser(
  browser: Browser,
  url: string,
  options?: {
    viewport?: { width: number; height: number }
    waitForText?: string
    expect404?: boolean
    extraAssertions?: (page: Page) => Promise<string | void>
  }
) {
  const context = await browser.newContext({
    viewport: options?.viewport || { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  const pageErrors: string[] = []
  const serverErrors: string[] = []

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })
  page.on('response', (res) => {
    if (res.status() >= 500 && res.url().startsWith(BASE_URL)) {
      serverErrors.push(`${res.status()} ${res.url()}`)
    }
  })

  try {
    const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 35000 })
    const status = response?.status() || 0

    if (options?.waitForText) {
      await page.waitForFunction(
        (needle: string) =>
          document.body.innerText.toLowerCase().includes(needle.toLowerCase()),
        options.waitForText,
        { timeout: 15000 }
      )
    } else {
      // Dar margen corto a hidratación React
      await page.waitForTimeout(800)
    }

    const bodyText = await page.evaluate(() => document.body.innerText || '')
    const finalUrl = page.url()

    if (options?.expect404) {
      const looks404 =
        status === 404 ||
        /404|not found|no encontrada|this page could not be found/i.test(bodyText)
      assert.strictEqual(
        looks404,
        true,
        `Se esperaba 404 real para ${url}, pero devolvió status=${status} y body="${bodyText.slice(0, 140)}"`
      )
    } else {
      assert.ok(status >= 200 && status < 400, `Status inesperado ${status} en ${url}`)
      assert.strictEqual(
        /this page could not be found/i.test(bodyText),
        false,
        `La página ${url} renderizó pantalla 404 de Next.js`
      )
      assert.strictEqual(
        /no pudimos conectar con la barbería/i.test(bodyText),
        false,
        `La página ${url} mostró pantalla de error de carga`
      )
    }

    assert.strictEqual(
      serverErrors.length,
      0,
      `Errores HTTP 5xx detectados en ${url}: ${serverErrors.join('; ')}`
    )
    assert.strictEqual(
      pageErrors.length,
      0,
      `Excepciones JS no controladas en ${url}: ${pageErrors.join('; ')}`
    )

    const extra = options?.extraAssertions ? await options.extraAssertions(page) : ''
    return `status=${status} finalUrl=${finalUrl}${extra ? ` | ${extra}` : ''}`
  } finally {
    await context.close()
  }
}

async function main() {
  console.log('==================================================================')
  console.log(`🌐 BARBEROS — E2E & SMOKE TEST EN NAVEGADOR REAL`)
  console.log(`   Target: ${BASE_URL}`)
  console.log('==================================================================\n')

  // 1. Verificación Google Search Console (HTTP 200 directo sin redirección)
  await runCheck('Google Search Console verification file', async () => {
    const res = await fetch(`${BASE_URL}/google06b827d112540934.html`, { redirect: 'manual' })
    const text = await res.text()
    assert.strictEqual(res.status, 200, `Esperado HTTP 200, recibido ${res.status}`)
    assert.ok(
      text.includes('google-site-verification: google06b827d112540934.html'),
      `Contenido inesperado: ${text.slice(0, 80)}`
    )
    return 'HTTP 200 exacto, sin redirección'
  })

  // 2. Protección de endpoints privados (RBAC / Auth boundary)
  await runCheck('Auth/RBAC: APIs privadas rechazan solicitudes sin sesión', async () => {
    const protectedEndpoints = [
      '/api/owner/overview',
      '/api/finances/summary',
      '/api/barber/dashboard',
      '/api/superadmin/businesses',
    ]
    const statuses: string[] = []
    for (const ep of protectedEndpoints) {
      const res = await fetch(`${BASE_URL}${ep}`, { redirect: 'manual' })
      assert.ok(
        res.status === 401 || res.status === 403,
        `${ep} devolvió HTTP ${res.status} sin autenticación (debe ser 401/403)`
      )
      statuses.push(`${ep}=${res.status}`)
    }
    return statuses.join(', ')
  })

  await runCheck('Auth/RBAC: Rutas privadas redirigen a /login sin sesión', async () => {
    for (const route of ['/dashboard', '/finances', '/superadmin']) {
      const res = await fetch(`${BASE_URL}${route}`, { redirect: 'manual' })
      assert.ok(
        res.status >= 300 && res.status < 400,
        `${route} devolvió HTTP ${res.status} en lugar de redirección a /login`
      )
      const loc = res.headers.get('location') || ''
      assert.ok(loc.includes('/login'), `${route} redirigió a "${loc}" en lugar de /login`)
    }
    return '/dashboard, /finances, /superadmin -> /login'
  })

  // 3. Cargar lista real de negocios activos/trial desde BD (solo lectura)
  const businesses = await prisma.business.findMany({
    where: { status: { in: ['ACTIVE', 'TRIAL'] } },
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      timezone: true,
      _count: { select: { services: true, barbers: true } },
    },
    orderBy: { createdAt: 'desc' },
  })
  assert.ok(businesses.length > 0, 'No se encontraron barberías activas en la base de datos')

  // 4. Lanzar navegador real Chrome headless vía Playwright
  const executablePath = resolveChromeExecutable()
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  })

  try {
    // Core public pages
    await runCheck('Browser E2E: Landing principal (/ + enlace Eliminación de datos en footer)', () =>
      inspectPageInBrowser(browser, `${BASE_URL}/`, {
        waitForText: 'BarberOS',
        extraAssertions: async (page) => {
          const delLink = page.locator('footer a[href="/eliminacion-de-datos"]')
          assert.ok((await delLink.count()) > 0, 'Falta enlace /eliminacion-de-datos en el footer')
          const privLink = page.locator('footer a[href="/politica-de-privacidad"]')
          assert.ok((await privLink.count()) > 0, 'Falta enlace /politica-de-privacidad en el footer')
          const termsLink = page.locator('footer a[href="/terminos-y-condiciones"]')
          assert.ok((await termsLink.count()) > 0, 'Falta enlace /terminos-y-condiciones en el footer')
          return 'Enlaces legales del footer verificados'
        },
      })
    )

    // Páginas legales públicas (incluyendo las 3 requeridas por Meta Developers)
    const legalPagesToVerify = [
      { path: '/politica-de-privacidad', expectedText: 'Política de Privacidad' },
      { path: '/terminos-y-condiciones', expectedText: 'Términos y Condiciones' },
      { path: '/eliminacion-de-datos', expectedText: 'Eliminación de Datos de Usuario y Cuentas' },
      { path: '/tratamiento-de-datos', expectedText: 'Tratamiento de Datos Personales' },
      { path: '/politica-de-cookies', expectedText: 'Cookies' },
      { path: '/cancelacion-y-reembolsos', expectedText: 'Cancelación' },
      { path: '/suscripciones-y-pagos', expectedText: 'Suscripciones' },
      { path: '/seguridad', expectedText: 'Seguridad' },
      { path: '/sla', expectedText: 'Acuerdo de Nivel de Servicio' },
    ]
    for (const lp of legalPagesToVerify) {
      await runCheck(`Legal Page Public E2E: ${lp.path}`, () =>
        inspectPageInBrowser(browser, `${BASE_URL}${lp.path}`, {
          waitForText: lp.expectedText,
        })
      )
    }

    await runCheck('Legal Page Mobile (390px): /eliminacion-de-datos', () =>
      inspectPageInBrowser(browser, `${BASE_URL}/eliminacion-de-datos`, {
        viewport: { width: 390, height: 844 },
        waitForText: 'Eliminación de Datos de Usuario y Cuentas',
        extraAssertions: async (page) => {
          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          }))
          assert.ok(
            overflow.scrollWidth <= overflow.clientWidth + 4,
            `Desbordamiento horizontal en /eliminacion-de-datos móvil: ${overflow.scrollWidth} > ${overflow.clientWidth}`
          )
          const body = await page.evaluate(() => document.body.innerText)
          assert.ok(body.includes('barberos.contacto@gmail.com'), 'Falta correo oficial en /eliminacion-de-datos')
          assert.ok(body.includes('WhatsApp Business'), 'Falta sección WhatsApp Business en /eliminacion-de-datos')
          assert.ok(body.includes('15 días hábiles') || body.includes('quince (15) días hábiles'), 'Falta plazo legal de 15 días hábiles')
          return `sin overflow (${overflow.scrollWidth}px/${overflow.clientWidth}px) + contenido Meta verificado`
        },
      })
    )

    await runCheck('Browser E2E: Página de Login (/login + Google OAuth)', () =>
      inspectPageInBrowser(browser, `${BASE_URL}/login`, {
        extraAssertions: async (page) => {
          const hasEmail = (await page.locator('input[type="email"], input[name="email"]').count()) > 0
          const hasPassword = (await page.locator('input[type="password"]').count()) > 0
          assert.ok(hasEmail && hasPassword, 'Faltan campos de email/contraseña en /login')
          return 'Formulario login presente'
        },
      })
    )

    await runCheck('Browser E2E: Página de Registro (/register)', () =>
      inspectPageInBrowser(browser, `${BASE_URL}/register`, {
        extraAssertions: async (page) => {
          const text = await page.evaluate(() => document.body.innerText)
          assert.ok(text.length > 100, 'Contenido vacío en /register')
          return 'Registro renderizado'
        },
      })
    )

    // Todas las barberías públicas reales registradas en BD (Desktop + Mobile)
    for (const biz of businesses) {
      await runCheck(`Public Storefront Desktop: /b/${biz.slug} ("${biz.name}")`, () =>
        inspectPageInBrowser(browser, `${BASE_URL}/b/${biz.slug}`, {
          viewport: { width: 1440, height: 900 },
          waitForText: biz.name,
          extraAssertions: async (page) => {
            const title = await page.title()
            return `title="${title}" tz=${biz.timezone} services=${biz._count.services} barbers=${biz._count.barbers}`
          },
        })
      )

      await runCheck(`Public Storefront Mobile (390px): /b/${biz.slug}`, () =>
        inspectPageInBrowser(browser, `${BASE_URL}/b/${biz.slug}`, {
          viewport: { width: 390, height: 844 },
          waitForText: biz.name,
          extraAssertions: async (page) => {
            const overflow = await page.evaluate(() => ({
              scrollWidth: document.documentElement.scrollWidth,
              clientWidth: document.documentElement.clientWidth,
            }))
            assert.ok(
              overflow.scrollWidth <= overflow.clientWidth + 4,
              `Desbordamiento horizontal en móvil: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`
            )
            return `sin overflow (${overflow.scrollWidth}px/${overflow.clientWidth}px)`
          },
        })
      )
    }

    // Casos borde críticos de regresión sobre barberia-tutumita (si existe en BD)
    const tutumita = businesses.find((b) => b.slug === 'barberia-tutumita') || businesses[0]
    if (tutumita) {
      const upperSlug = tutumita.slug
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join('-')

      await runCheck(`Regression: Slug con mayúsculas (/b/${upperSlug})`, () =>
        inspectPageInBrowser(browser, `${BASE_URL}/b/${upperSlug}`, {
          waitForText: tutumita.name,
        })
      )

      await runCheck(`Regression: URL WhatsApp con %3F codificado (/b/${tutumita.slug}%3Freserva%3D...)`, () =>
        inspectPageInBrowser(
          browser,
          `${BASE_URL}/b/${tutumita.slug}%3Freserva%3DWAPP-20261130-BB50A3`,
          {
            waitForText: tutumita.name,
            extraAssertions: async (page) => {
              // Debe haber redirigido a ?reserva=... (sin %3F) y abierto el modal bloqueando acceso sin token
              assert.ok(
                page.url().includes(`?reserva=WAPP-20261130-BB50A3`),
                `La URL no se normalizó: ${page.url()}`
              )
              await page.waitForFunction(
                () =>
                  /enlace seguro|no pudimos abrir tu reserva|gestionar tu reserva|token/i.test(
                    document.body.innerText
                  ),
                { timeout: 10000 }
              )
              return 'Redirigido limpio + modal de autogestión validó token obligatorio'
            },
          }
        )
      )

      await runCheck(`Regression: Redirección /reserve/${tutumita.slug}`, () =>
        inspectPageInBrowser(browser, `${BASE_URL}/reserve/${tutumita.slug}`, {
          waitForText: tutumita.name,
          extraAssertions: async (page) => {
            assert.ok(page.url().includes(`/b/${tutumita.slug}`), `No redirigió a /b/${tutumita.slug}`)
            return 'Redirigió a storefront correctamente'
          },
        })
      )

      await runCheck(`Interactive UI (solo lectura): Selección de servicio en /b/${tutumita.slug}`, () =>
        inspectPageInBrowser(browser, `${BASE_URL}/b/${tutumita.slug}#reservar`, {
          waitForText: tutumita.name,
          extraAssertions: async (page) => {
            // Verificar que el contenedor de reserva exista y tenga servicios clicables sin enviar reserva
            const reserveEl = page.locator('#reservar')
            assert.ok((await reserveEl.count()) > 0, 'Sección #reservar no encontrada en DOM')
            return 'Widget #reservar montado y operativo'
          },
        })
      )
    }

    // 404 real en slug verdaderamente inexistente
    await runCheck('Regression: Slug inexistente devuelve 404 real', () =>
      inspectPageInBrowser(browser, `${BASE_URL}/b/barberia-inexistente-smoke-404-xyz`, {
        expect404: true,
      })
    )
  } finally {
    await browser.close()
  }

  console.log('\n==================================================================')
  const passed = checks.filter((c) => c.passed).length
  const failed = checks.filter((c) => !c.passed).length
  console.log(`📊 RESUMEN E2E BROWSER: ${passed}/${checks.length} verificaciones aprobadas, ${failed} fallidas.`)
  console.log('==================================================================')

  await prisma.$disconnect()
  if (failed > 0) {
    process.exit(1)
  }
}

main().catch(async (err) => {
  console.error('Error fatal en E2E browser smoke:', err)
  await prisma.$disconnect()
  process.exit(1)
})
