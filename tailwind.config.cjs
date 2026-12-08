// Builds app.css (the pre-built styles that replaced the in-browser Tailwind compiler in v7).
// After changing classes in any .js / index.html file, rebuild once:
//   npx tailwindcss@3.4 -c tailwind.config.cjs -i tailwind.in.css -o app.css --minify
module.exports = {
  content: ['./*.js', './index.html'],
  theme: { extend: {
    fontFamily: { head: ['var(--pk-font)'], body: ['var(--pk-font)'] },
    // "wa" = the theme's primary colour (CSS variables set by theme.js)
    colors: {
      wa: { DEFAULT: 'rgb(var(--pk-primary) / <alpha-value>)', dark: 'rgb(var(--pk-primary-dark) / <alpha-value>)', light: 'rgb(var(--pk-primary-light) / <alpha-value>)', bubble: 'rgb(var(--pk-bubble) / <alpha-value>)' },
      ink: 'rgb(var(--pk-text) / <alpha-value>)',
    },
  } },
};
