/** Cross-cutting: roles and routes, both languages, sessions, deep links and narrow screens. */
import type { Page } from '@playwright/test'
import { apiAs, expect, test, visit } from './support.ts'

const USERS = [
  { user: 'admin', password: 'admin123', home: '/reports', nav: ['Báo cáo', 'Tài khoản', 'Nhật ký hệ thống'],
    forbidden: ['/patients', '/queue', '/worklist', '/encounters/1'] },
  { user: 'letan', password: 'demo123', home: '/patients', nav: ['Tiếp đón', 'Bệnh nhân'],
    forbidden: ['/encounters/1', '/worklist', '/reports', '/accounts', '/audit'] },
  { user: 'dieuduong', password: 'demo123', home: '/queue', nav: ['Hàng chờ đo sinh hiệu', 'Bệnh nhân'],
    forbidden: ['/worklist', '/reports', '/accounts', '/audit'] },
  { user: 'bsnoi', password: 'demo123', home: '/queue', nav: ['Hàng chờ khám', 'Bệnh nhân'],
    forbidden: ['/worklist', '/reports', '/accounts', '/audit'] },
  { user: 'ktvxn', password: 'demo123', home: '/worklist', nav: ['Danh sách chỉ định – Xét nghiệm'],
    forbidden: ['/patients', '/queue', '/encounters/1', '/reports', '/accounts', '/audit'] },
]

for (const u of USERS) {
  test(`${u.user}: lands on ${u.home}, sees only its menu, other addresses send it home`, async ({ app }) => {
    const page = await app.login(u.user, u.password)
    await expect(page).toHaveURL(new RegExp(`${u.home}$`))
    await expect(page.getByRole('navigation').getByRole('link')).toHaveText(u.nav)
    for (const path of [...u.forbidden, '/khong-co-trang-nay']) {
      await page.goto(path)
      await expect(page, path).toHaveURL(new RegExp(`${u.home}$`))
    }
  })
}

/** An untranslated key looks like "section.name"; Vietnamese chrome left over in English is also a miss. */
async function checkEnglish(page: Page, where: string) {
  await expect(page.locator('.mantine-Loader-root')).toHaveCount(0)
  const text = await page.locator('body').innerText()
  const keys = text.match(
    /\b(app|common|auth|nav|role|paraType|gender|encStatus|orderStatus|patient|encounter|vitals|exam|diagnosis|history|rx|order|lab|imaging|disposition|workspace|record|account|report|audit|errors)\.[a-zA-Z_]+/g,
  )
  expect(keys, `untranslated keys on ${where}`).toBeNull()
  const chrome = text.match(
    /Đăng xuất|Trạng thái|Chưa có dữ liệu|Thao tác|Tìm kiếm|Bệnh nhân|Sinh hiệu|Chẩn đoán|Đơn thuốc|Chỉ định|Làm mới|Ngày sinh|Giới tính/g,
  )
  expect(chrome, `Vietnamese interface text on ${where}`).toBeNull()
}

test('every screen reads in English without raw keys', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const doctorApi = await apiAs(baseURL!, 'bsnoi')
  await doctorApi.post(`/encounters/${seeded.encounter.id}/orders`, { service_codes: ['XN002'] })

  const english = async (user: string, password = 'demo123') => {
    const page = await app.login(user, password)
    await page.getByTestId('lang-switch').getByText('EN').click()
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
    return page
  }
  const visitPages = async (page: Page, paths: string[]) => {
    for (const path of paths) {
      await page.goto(path)
      await checkEnglish(page, path)
    }
  }
  const tabs = async (page: Page, where: string) => {
    const all = page.getByRole('tab')
    for (let i = 0; i < (await all.count()); i++) {
      await all.nth(i).click()
      await checkEnglish(page, `${where} tab ${i}`)
    }
  }

  const doctor = await english('bsnoi')
  await visitPages(doctor, ['/queue', '/patients', `/encounters/${seeded.encounter.id}`])
  await tabs(doctor, 'encounter')
  await doctor.goto(`/patients/${seeded.patient.id}`)
  await tabs(doctor, 'patient')

  const reception = await english('letan')
  await visitPages(reception, ['/patients', '/queue', `/patients/${seeded.patient.id}`])
  await reception.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await checkEnglish(reception, 'patient form')

  const admin = await english('admin', 'admin123')
  await visitPages(admin, ['/reports', '/accounts', '/audit'])

  const lab = await english('ktvxn')
  await visitPages(lab, ['/worklist'])
  await lab.getByRole('button', { name: /Receive/ }).first().click()
  await expect(lab).toHaveURL(/\/worklist\/\d+/)
  await checkEnglish(lab, 'lab entry')

  // the choice survives a reload
  await lab.reload()
  await expect(lab.getByRole('button', { name: 'Sign out' })).toBeVisible()
})

test('a broken or removed session returns to the login screen; logging out really logs out', async ({ app }) => {
  app.expectError('401 UNAUTHENTICATED')
  const page = await app.login('letan')
  await page.evaluate(() => localStorage.setItem('his.token', 'not-a-token'))
  await page.reload()
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()

  await page.getByRole('textbox', { name: 'Tên đăng nhập' }).fill('letan')
  await page.getByLabel('Mật khẩu').first().fill('demo123')
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page.getByRole('button', { name: 'Đăng xuất' })).toBeVisible()
  await page.getByRole('link', { name: 'Tiếp đón' }).click()
  await page.getByRole('button', { name: 'Đăng xuất' }).click()
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/patients$/)
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible() // still signed out
  await page.reload()
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('his.token'))).toBeNull()
})

test('deep links survive a reload, and a missing record says so', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const doctor = await app.login('bsnoi')
  await doctor.goto(`/encounters/${seeded.encounter.id}`)
  await doctor.reload()
  await expect(doctor.getByRole('heading', { name: new RegExp(seeded.name) })).toBeVisible()

  app.expectError('404 NOT_FOUND')
  await doctor.goto('/encounters/99999999')
  await expect(doctor.getByRole('main').getByText('Không tìm thấy dữ liệu')).toBeVisible()
  await doctor.goto('/patients/99999999')
  await expect(doctor.getByRole('main').getByText('Không tìm thấy dữ liệu')).toBeVisible()
})

test('narrow screen: menu in a drawer and no sideways page scroll', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const phone = { width: 390, height: 844 }
  const fits = async (page: Page, where: string) => {
    await expect(page.locator('.mantine-Loader-root')).toHaveCount(0)
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width, `page width on ${where}`).toBeLessThanOrEqual(phone.width)
    // a table wider than its card must scroll: a card that merely cuts it off makes columns unreachable
    const clipped = await page.locator('table').evaluateAll((tables) =>
      tables.filter((table) => {
        for (let box = table.parentElement; box && box !== document.body; box = box.parentElement) {
          const overflow = getComputedStyle(box).overflowX
          if (overflow === 'auto' || overflow === 'scroll') return false
          if (overflow !== 'visible' && table.getBoundingClientRect().right > box.getBoundingClientRect().right + 1) return true
        }
        return false
      }).map((table) => table.querySelector('tr')?.textContent ?? '?'),
    )
    expect(clipped, `tables cut off on ${where}`).toEqual([])
    await page.screenshot({ path: `screens/phone-${where.replace(/\W+/g, '-')}.png`, fullPage: true })
  }
  const open = async (user: string, password: string, paths: string[]) => {
    const page = await app.page(user, phone)
    await page.goto('/')
    await fits(page, `login ${user}`)
    await page.getByRole('textbox', { name: 'Tên đăng nhập' }).fill(user)
    await page.getByLabel('Mật khẩu').first().fill(password)
    await page.getByRole('button', { name: 'Đăng nhập' }).click()
    await expect(page.locator('header')).toBeVisible()
    for (const path of paths) {
      await page.goto(path)
      await fits(page, `${user} ${path}`)
    }
    return page
  }

  const doctor = await open('bsnoi', 'demo123', ['/queue', '/patients', `/encounters/${seeded.encounter.id}`,
    `/patients/${seeded.patient.id}`])
  await expect(doctor.getByRole('link', { name: 'Hàng chờ khám' })).not.toBeInViewport()
  await doctor.locator('header button.mantine-Burger-root').click()
  await doctor.getByRole('link', { name: 'Hàng chờ khám' }).click()
  await expect(doctor).toHaveURL(/\/queue$/)
  await expect(doctor.getByRole('link', { name: 'Hàng chờ khám' })).not.toBeInViewport()

  await open('admin', 'admin123', ['/reports', '/accounts', '/audit'])
  await open('ktvxn', 'demo123', ['/worklist'])
  await open('letan', 'demo123', ['/queue'])
})
