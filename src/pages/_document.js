import { Html, Head, Main, NextScript } from 'next/document'

// Runs before first paint so dark mode visitors never see a white flash.
// A saved choice wins; otherwise follow the system setting.
const setTheme = `
(function () {
  try {
    var saved = localStorage.getItem('theme');
    var theme = saved === 'light' || saved === 'dark' ? saved
      : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#121219' : '#FAFAFA');
  } catch (e) {}
})();
`

export default function Document() {
  return (
    <Html lang="en">
      <Head>
        <meta name="theme-color" content="#FAFAFA" />
        <script dangerouslySetInnerHTML={{ __html: setTheme }} />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  )
}
