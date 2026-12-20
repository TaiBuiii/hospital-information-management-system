/** Administrator: UC45–52 accounts, UC55–58 reports and the audit trail. */
import {
  apiAs, choose, confirmModal, dayFromNow, dialog, expect, fill, row, signIn, test, textbox, uniqueName, visit,
} from './support.ts'

test('accounts: validation, create, edit, role filter, and locking including self-lock', async ({ app }) => {
  const username = `dd_${uniqueName().toLowerCase()}`
  const admin = await app.login('admin', 'admin123')
  await admin.getByRole('link', { name: 'Tài khoản' }).click()
  await expect(admin.getByPlaceholder('Tên đăng nhập')).toHaveCount(0)
  await admin.getByRole('button', { name: 'Thêm tài khoản' }).click()
  const form = dialog(admin, 'Thêm tài khoản')
  const password = form.getByLabel('Mật khẩu').first()

  await fill(form, 'Tên đăng nhập', 'có dấu')
  await password.fill('123')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('3–50 ký tự: chữ không dấu, số, _ hoặc .')).toBeVisible()
  await expect(form.getByText('Tối thiểu 6 ký tự')).toBeVisible()
  await expect(form.getByText('Bắt buộc nhập')).toBeVisible() // full name

  await choose(admin, textbox(form, 'Vai trò'), 'Kỹ thuật viên')
  await fill(form, 'Tên đăng nhập', 'letan')
  await fill(form, 'Họ tên', 'Người Mới')
  await password.fill('matkhau1')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('Bắt buộc nhập')).toBeVisible() // paraclinical type
  await choose(admin, textbox(form, 'Vai trò'), 'Điều dưỡng')
  app.expectError('409 USERNAME_EXISTS')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form.getByText('Tên đăng nhập đã tồn tại').first()).toBeVisible()
  await fill(form, 'Tên đăng nhập', username)
  await choose(admin, textbox(form, 'Khoa'), 'Khoa Nhi')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect(form).toBeHidden()

  await expect(row(admin, username)).toContainText('Khoa Nhi')

  const nurse = await app.page(username)
  await signIn(nurse, username, 'matkhau1')
  await expect(nurse.getByText('Điều dưỡng · Khoa Nhi')).toBeVisible()

  await row(admin, username).getByRole('button', { name: 'Sửa' }).click()
  const edit = dialog(admin, 'Sửa tài khoản')
  await fill(edit, 'Họ tên', 'Điều Dưỡng Đổi Tên')
  await edit.getByLabel('Mật khẩu mới', { exact: false }).first().fill('matkhau2')
  await edit.getByRole('button', { name: 'Lưu' }).click()
  await expect(edit).toBeHidden()
  await expect(row(admin, username)).toContainText('Điều Dưỡng Đổi Tên')

  // locking ends the running session at its next request and blocks signing in
  await row(admin, username).getByRole('button', { name: 'Khóa' }).click()
  await confirmModal(admin, `Khóa tài khoản ${username}?`)
  await expect(row(admin, username)).toContainText('Đã khóa')
  // Locked is the final state: no edit, no unlock
  await expect(row(admin, username).getByRole('button')).toHaveCount(0)
  app.expectError('401 UNAUTHENTICATED', '401 ACCOUNT_LOCKED', '401 INVALID_CREDENTIALS')
  await nurse.getByRole('link', { name: 'Bệnh nhân' }).click()
  await expect(nurse.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
  const enter = async (secret: string) => {
    await nurse.getByRole('textbox', { name: 'Tên đăng nhập' }).fill(username)
    await nurse.getByLabel('Mật khẩu').first().fill(secret)
    await nurse.getByRole('button', { name: 'Đăng nhập' }).click()
  }
  await enter('matkhau2')
  await expect(nurse.getByText('Tài khoản đã bị khóa')).toBeVisible()

  await enter('matkhau1') // the password was changed before the account was locked
  await expect(nurse.getByText('Sai tên đăng nhập hoặc mật khẩu')).toBeVisible()

  await choose(admin, admin.getByPlaceholder('Vai trò'), 'Lễ tân')
  await expect(row(admin, 'letan')).toBeVisible()
  await expect(row(admin, 'bsnoi')).toHaveCount(0)

  // An administrator cannot demote their own account, but can lock it. Locking is final and
  // `admin` is shared by every other test, so a throw-away administrator does it.
  const ownName = `dd_${uniqueName().toLowerCase()}`
  const api = await apiAs(app.baseURL, 'admin', 'admin123')
  await api.post('/accounts', { username: ownName, full_name: 'Quản Trị Tạm', role: 'ADMIN', password: 'matkhau1' })
  const self = await app.login(ownName, 'matkhau1')
  await self.getByRole('link', { name: 'Tài khoản' }).click()
  await choose(self, self.getByPlaceholder('Vai trò'), 'Quản trị viên')
  const own = row(self, ownName)
  await expect(own.getByRole('button', { name: 'Khóa' })).toBeVisible()
  app.expectError('409 CANNOT_DEMOTE_SELF')
  await own.getByRole('button', { name: 'Sửa' }).click()
  const ownEdit = dialog(self, 'Sửa tài khoản')
  await choose(self, textbox(ownEdit, 'Vai trò'), 'Bác sĩ')
  await ownEdit.getByRole('button', { name: 'Lưu' }).click()
  await expect(self.getByText('Không thể tự đổi vai trò của mình')).toBeVisible()
  await ownEdit.getByRole('button', { name: 'Hủy' }).click()

  await own.getByRole('button', { name: 'Khóa' }).click()
  await confirmModal(self, `Khóa tài khoản ${ownName}?`)
  await expect(self.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
})

test('an administrator can delete only their own account', async ({ app }) => {
  const ownName = `dd_${uniqueName().toLowerCase()}`
  const api = await apiAs(app.baseURL, 'admin', 'admin123')
  await api.post('/accounts', { username: ownName, full_name: 'Quản Trị Xóa', role: 'ADMIN', password: 'matkhau1' })
  const self = await app.login(ownName, 'matkhau1')
  await self.getByRole('link', { name: 'Tài khoản' }).click()
  await choose(self, self.getByPlaceholder('Vai trò'), 'Quản trị viên')
  await expect(row(self, 'admin').filter({ hasNot: self.getByText(ownName) }).getByRole('button', { name: 'Xóa' })).toHaveCount(0)
  await row(self, ownName).getByRole('button', { name: 'Xóa' }).click()
  await confirmModal(self, `Xóa tài khoản ${ownName}?`)
  await expect(self.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()

  app.expectError('401 INVALID_CREDENTIALS')
  await self.getByRole('textbox', { name: 'Tên đăng nhập' }).fill(ownName)
  await self.getByLabel('Mật khẩu').first().fill('matkhau1')
  await self.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(self.getByText('Sai tên đăng nhập hoặc mật khẩu')).toBeVisible()
})

test('reports follow the chosen date range', async ({ app }) => {
  const admin = await app.login('admin', 'admin123')
  const total = () => admin.getByText('Số lượt khám', { exact: true }).locator('xpath=following-sibling::*[1]')
  await expect(total()).not.toHaveText('0')
  const all = Number(await total().innerText())

  await admin.getByRole('button', { name: /\d{2}\/\d{2}\/\d{4}/ }).click()
  const today = admin.locator('button[data-today]')
  await today.click()
  await expect(total()).not.toHaveText('0') // keeps the old figures while the range is half chosen
  await today.click()
  await expect(admin.getByRole('button', { name: `${dayFromNow(0)} – ${dayFromNow(0)}` })).toBeVisible()
  await expect(total()).not.toHaveText(String(all))
  expect(Number(await total().innerText())).toBeGreaterThan(0)
  expect(Number(await total().innerText())).toBeLessThan(all)
})

test('audit trail: who changed what, filtered by object', async ({ app, baseURL }) => {
  const seeded = await visit(baseURL!, 'IN_PROGRESS')
  const api = await apiAs(baseURL!, 'bsnoi')
  await api.post(`/encounters/${seeded.encounter.id}/diagnoses`, { icd10_code: 'J00', type: 'FINAL', is_primary: true })

  const admin = await app.login('admin', 'admin123')
  await admin.getByRole('link', { name: 'Nhật ký hệ thống' }).click()
  await choose(admin, admin.getByPlaceholder('Đối tượng'), 'Lượt khám')
  await admin.getByPlaceholder('ID').fill(String(seeded.encounter.id))
  const entries = admin.locator('tbody tr')
  await expect(entries).toHaveCount(3) // registered, vital signs taken, exam started
  await expect(entries.nth(0)).toContainText('BS. Lê Văn Nội')
  await expect(entries.nth(0)).toContainText('Sửa')
  await expect(entries.nth(1)).toContainText('dieuduong')
  await expect(entries.nth(2)).toContainText('letan')
  await expect(entries.nth(2)).toContainText('Thêm')
  await admin.getByPlaceholder('ID').fill('999999')
  await expect(admin.getByText('Chưa có dữ liệu')).toBeVisible()
})
