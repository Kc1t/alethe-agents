import { captureScreenshot } from '../support/screenshot'

const WAIT_MS = 10000

describe('Home redesign and report window', () => {
  it('opens lessons through Alethe and supports keyboard navigation', async () => {
    const character = await $('button[aria-label="Aprenda a usar a Alethe"]')
    await character.waitForClickable({ timeout: WAIT_MS })
    await character.click()
    const dialog = await $('[role="dialog"]')
    await dialog.waitForDisplayed({ timeout: WAIT_MS })
    const first = await dialog.$('[role="tab"]')
    await first.click()
    await browser.keys('ArrowDown')
    expect(await dialog.$('#learn-tab-1').getAttribute('aria-selected')).toBe('true')
    await browser.keys('Escape')
    expect(await character.isFocused()).toBe(true)
  })

  it('opens the report from Home and preserves text between Bug and Idea', async () => {
    const home = await $('[data-home-hero]')
    await home.waitForDisplayed({ timeout: WAIT_MS })
    const report = await $('button*=Reportar bug')
    await report.click()
    const dialog = await $('[role="dialog"]')
    await dialog.waitForDisplayed({ timeout: WAIT_MS })
    const next = await dialog.$('button*=Continuar no GitHub')
    expect(await next.isEnabled()).toBe(false)
    await dialog.$('#report-text').setValue('The terminal froze when switching tabs')
    expect(await next.isEnabled()).toBe(true)
    await dialog.$('#report-steps').setValue('Open two terminals and switch tabs')
    await dialog.$('button=Ideia').click()
    expect(await dialog.$('#report-text').getValue()).toBe('The terminal froze when switching tabs')
    expect(await dialog.$('#report-steps').isExisting()).toBe(false)
    await dialog.$('button=Bug').click()
    expect(await dialog.$('#report-steps').getValue()).toBe('Open two terminals and switch tabs')
    await captureScreenshot('home--report')
    await dialog.$('button[aria-label="Fechar"]').click()
    await home.waitForDisplayed({ timeout: WAIT_MS })
  })

  it('opens usage and time from the footer', async () => {
    await $('button*=Uso e tempo').click()
    const dialog = await $('[role="dialog"]')
    await dialog.waitForDisplayed({ timeout: WAIT_MS })
    expect(await dialog.$('h2*=Uso e tempo').isDisplayed()).toBe(true)
    await captureScreenshot('home--usage-time')
    await dialog.$('button[aria-label="Fechar"]').click()
  })
})
