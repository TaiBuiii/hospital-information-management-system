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
import { crc32, deflateSync } from 'node:zlib'

export { expect }
export const PASSWORD = 'demo123'

/** One browser context per user. Any console error, crash or unexpected API error fails the test. */
export class App {
  private contexts: BrowserContext[] = []
  private problems: string[] = []
  private pending: Promise<void>[] = []
  private expected = new Set<string>()
  private readonly browser: Browser
  readonly baseURL: string

  constructor(browser: Browser, baseURL: string) {
    this.browser = browser
    this.baseURL = baseURL
  }

  /** API errors the test provokes on purpose, written as "409 CCCD_EXISTS". */
  expectError(...errors: string[]) {
    errors.forEach((e) => this.expected.add(e))
  }

  async page(who: string, viewport = { width: 1440, height: 900 }): Promise<Page> {
    const context = await this.browser.newContext({
      baseURL: this.baseURL,
      viewport,
      locale: 'vi-VN',
      timezoneId: 'Asia/Ho_Chi_Minh',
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
      this.problems.push(`${who}: ${r.request().method()} ${new URL(r.url()).pathname} -> ${key} ${JSON.stringify(body)}`)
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

export const test = base.extend<{ app: App }>({
  app: async ({ browser, baseURL }, use) => {
    const app = new App(browser, baseURL!)
    await use(app)
    await app.verify()
    await app.close()
  },
})

export async function signIn(page: Page, username: string, password = PASSWORD) {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Tên đăng nhập' }).fill(username)
  await page.getByLabel('Mật khẩu', { exact: false }).first().fill(password)
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page.getByRole('button', { name: 'Đăng xuất' })).toBeVisible()
}

// ---------- form helpers ----------
/** Text inputs, text areas and Mantine selects (which are comboboxes), found by their exact label. */
export const textbox = (scope: Page | Locator, name: string) =>
  scope.getByRole('textbox', { name, exact: true }).or(scope.getByRole('combobox', { name, exact: true }))

export async function fill(scope: Page | Locator, name: string, value: string) {
  await textbox(scope, name).fill(value)
}

/** Type a date as a user would (DD/MM/YYYY) and leave the field. */
export async function typeDate(scope: Page | Locator, name: string, value: string) {
  const input = textbox(scope, name)
  await input.fill(value)
  await input.press('Tab')
  await expect(input).toHaveValue(value)
}

/** Open a (searchable) select, optionally type to search, and pick the option. */
export async function choose(page: Page, input: Locator, option: string | RegExp, search?: string) {
  await input.click()
  if (search !== undefined) await input.fill(search)
  await page.getByRole('option', { name: option }).first().click()
}

export const dialog = (page: Page, title: string | RegExp) => page.getByRole('dialog', { name: title })
export const row = (page: Page | Locator, text: string | RegExp) => page.getByRole('row').filter({ hasText: text })

export async function confirmModal(page: Page, title: string | RegExp) {
  await dialog(page, title).getByRole('button', { name: 'Xác nhận' }).click()
  await expect(dialog(page, title)).toBeHidden()
}

// ---------- data ----------
const letters = 'abcdefghiklmnopqrstuvxy'
export const uniqueName = () =>
  'Z' + Array.from({ length: 6 }, () => letters[Math.floor(Math.random() * letters.length)]).join('')
export const uniqueCccd = () =>
  '0' + String(Date.now()).slice(-7) + String(Math.floor(Math.random() * 10_000)).padStart(4, '0')

export function dayFromNow(days: number) {
  const d = new Date(Date.now() + days * 86_400_000)
  const [y, m, day] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d).split('-')
  return `${day}/${m}/${y}`
}

/** A real (decodable) PNG, so the browser can prove the upload round trip. */
export function png(width = 160, height = 120): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 0, 0, 0, 0], 8) // 8-bit grey
  const raw = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw[y * (width + 1) + x + 1] = (x + y) % 256
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------- set-up through the API (for preconditions only) ----------
export async function apiAs(baseURL: string, username: string, password = PASSWORD) {
  const ctx = await request.newContext({ baseURL })
  const login = await ctx.post('/api/auth/login', { data: { username, password } })
  expect(login.ok(), await login.text()).toBeTruthy()
  const headers = { Authorization: `Bearer ${(await login.json()).access_token}` }
  const call = async (method: 'get' | 'post' | 'put', url: string, data?: unknown) => {
    const res = await ctx[method](`/api${url}`, { headers, data })
    expect(res.ok(), `${method} ${url}: ${await res.text()}`).toBeTruthy()
    return res.json()
  }
  return {
    get: (url: string) => call('get', url),
    post: (url: string, data?: unknown) => call('post', url, data),
    put: (url: string, data?: unknown) => call('put', url, data),
  }
}

export const VITALS = {
  pulse: 80, systolic_bp: 120, diastolic_bp: 80, temperature: 37,
  respiratory_rate: 18, height_cm: 170, weight_kg: 65,
}

export type Stage = 'REGISTERED' | 'WAITING_EXAM' | 'IN_PROGRESS'

/** A new patient with an encounter in Khoa Nội, moved to the requested stage. */
export async function visit(baseURL: string, stage: Stage, patientData: Record<string, unknown> = {}) {
  const reception = await apiAs(baseURL, 'letan')
  const name = uniqueName()
  const patient = await reception.post('/patients', {
    cccd: uniqueCccd(), surname: 'Đặng Thị', forename: name, dob: '1988-03-21', gender: 'FEMALE', ...patientData,
  })
  const departments = await reception.get('/catalog/departments')
  const noi = departments.find((d: { code: string }) => d.code === 'NOI')
  const encounter = await reception.post('/encounters', {
    patient_id: patient.id, department_id: noi.id, chief_complaint: 'Đau đầu, mệt mỏi',
  })
  if (stage !== 'REGISTERED') await (await apiAs(baseURL, 'dieuduong')).post(`/encounters/${encounter.id}/vitals`, VITALS)
  if (stage === 'IN_PROGRESS') await (await apiAs(baseURL, 'bsnoi')).post(`/encounters/${encounter.id}/start`)
  return { patient, encounter, name, fullName: `Đặng Thị ${name}` }
}
