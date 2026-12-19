import {
  expect,
  request,
  test as base,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { apiAs, dayFromNow, png, uniqueCccd, uniqueName, VITALS, visit } from '../tests/support.ts'

export { apiAs, dayFromNow, expect, png, uniqueCccd, uniqueName, VITALS, visit }
export const PASSWORD = 'demo123'

/** Screenshots end up next to the report text, which includes them by file name. */
const IMAGES = path.resolve(process.cwd(), '../docs/chapter4/images')

export async function shot(page: Page, name: string, fullPage = false) {
  if ((process.env.BROWSER ?? 'chromium') !== 'chromium') return // figures come from the default engine only
  mkdirSync(IMAGES, { recursive: true })
  await page.waitForTimeout(400) // let animations and charts settle
  await page.screenshot({ path: path.join(IMAGES, `${name}.png`), fullPage })
}

/** One browser context per user, in English. Console errors and unexpected API errors fail the test case. */
export class EnApp {
  private contexts: BrowserContext[] = []
  private problems: string[] = []
  private pending: Promise<void>[] = []
  private expected = new Set<string>()

  constructor(private readonly browser: Browser, readonly baseURL: string) {}

  /** API errors a test case provokes on purpose, written as "409 CCCD_EXISTS". */
  expectError(...errors: string[]) {
    errors.forEach((e) => this.expected.add(e))
  }

  async page(who: string, viewport = { width: 1440, height: 900 }): Promise<Page> {
    const context = await this.browser.newContext({
      baseURL: this.baseURL, viewport, locale: 'en-US', timezoneId: 'Asia/Ho_Chi_Minh',
    })
    // English unless the user already chose a language (the switch is remembered across reloads)
    await context.addInitScript(() => {
      if (!localStorage.getItem('his.lang')) localStorage.setItem('his.lang', 'en')
    })
    this.contexts.push(context)
    const page = await context.newPage()
    page.on('pageerror', (e) => this.problems.push(`${who}: page error: ${e.message}`))
    page.on('console', (m) => {
      if (!['error', 'warning'].includes(m.type()) || m.text().startsWith('Failed to load resource')) return
      // Firefox's performance hint about sticky/fixed elements, not an error of the application
      if (m.text().includes('scroll-linked positioning effect')) return
      this.problems.push(`${who}: console ${m.type()}: ${m.text().slice(0, 300)}`)
    })
    page.on('response', (r) => {
      if (r.status() >= 400 && r.url().includes('/api/')) this.pending.push(this.record(r, who))
    })
    return page
  }

  private async record(r: Response, who: string) {
    const body = await r.json().catch(() => null)
    const key = `${r.status()} ${body?.error?.code}`
    if (!this.expected.has(key)) {
      this.problems.push(`${who}: ${r.request().method()} ${new URL(r.url()).pathname} -> ${key}`)
    }
  }

  async login(username: string, password = PASSWORD): Promise<Page> {
    const page = await this.page(username)
    await signIn(page, username, password)
    return page
  }

  async verify() {
    await Promise.all(this.pending)
    expect(this.problems, 'console errors and unexpected API errors').toEqual([])
  }

  async close() {
    await Promise.all(this.contexts.map((c) => c.close()))
  }
}

export const test = base.extend<{ app: EnApp }>({
  app: async ({ browser, baseURL }, use) => {
    const app = new EnApp(browser, baseURL!)
    await use(app)
    await app.verify()
    await app.close()
  },
})

export interface CaseMeta {
  id: string
  uc: string
  title: string
  input: string
  expected: string
}

/** One documented test case: its description is stored with the result and ends up in Section 4.3. */
export function tc(
  meta: CaseMeta,
  body: (ctx: { app: EnApp; baseURL: string; actual: (text: string) => void }) => Promise<void>,
) {
  test(`${meta.id} | ${meta.title}`, async ({ app }, testInfo) => {
    for (const [type, description] of Object.entries(meta)) testInfo.annotations.push({ type, description })
    const actual = (text: string) => testInfo.annotations.push({ type: 'actual', description: text })
    await body({ app, baseURL: app.baseURL, actual })
  })
}

export async function signIn(page: Page, username: string, password = PASSWORD) {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Username' }).fill(username)
  await page.getByLabel('Password', { exact: false }).first().fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

// ---------- form helpers ----------
/** Text inputs, text areas and Mantine selects (which are comboboxes), found by their exact label. */
export const textbox = (scope: Page | Locator, name: string) =>
  scope.getByRole('textbox', { name, exact: true }).or(scope.getByRole('combobox', { name, exact: true }))

export async function fill(scope: Page | Locator, name: string, value: string) {
  await textbox(scope, name).fill(value)
}

export async function choose(page: Page, input: Locator, option: string | RegExp, search?: string) {
  await input.click()
  if (search !== undefined) await input.fill(search)
  await page.getByRole('option', { name: option }).first().click()
}

export const dialog = (page: Page, title: string | RegExp) => page.getByRole('dialog', { name: title })
export const row = (page: Page | Locator, text: string | RegExp) => page.getByRole('row').filter({ hasText: text })

export async function confirmModal(page: Page, title: string | RegExp) {
  await dialog(page, title).getByRole('button', { name: 'Confirm' }).click()
  await expect(dialog(page, title)).toBeHidden()
}

/** The text of the last notification the user could read (success or error). */
export async function toastText(page: Page) {
  const toast = page.locator('.mantine-Notification-root').last()
  await expect(toast).toBeVisible()
  await expect(toast).toHaveText(/\S/) // WebKit can report an empty text while the notification slides in
  return ((await toast.textContent()) ?? '').replace(/\s+/g, ' ').trim()
}

export async function typeDate(scope: Page | Locator, name: string, value: string) {
  const input = textbox(scope, name)
  await input.fill(value)
  await input.press('Tab')
  await expect(input).toHaveValue(value)
}

/** A call whose refusal is the point of the test: returns the status and the body instead of failing. */
export async function apiStatus(baseURL: string, username: string, method: 'get' | 'post' | 'put', url: string, data?: unknown,
  password = PASSWORD) {
  const ctx = await request.newContext({ baseURL })
  const login = await ctx.post('/api/auth/login', { data: { username, password } })
  const headers = { Authorization: `Bearer ${(await login.json()).access_token}` }
  const res = await ctx[method](`/api${url}`, { headers, data })
  return { status: res.status(), body: await res.json().catch(() => null) }
}
