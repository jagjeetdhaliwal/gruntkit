// Vite turns `?url` imports into the built asset's address.
declare module '*?url' {
  const url: string;
  export default url;
}

// Vite turns `?raw` imports into the file's text.
declare module '*?raw' {
  const text: string;
  export default text;
}

// Vite injects imported style sheets into the page.
declare module '*.css';
