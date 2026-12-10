// Vite turns `?url` imports into the built asset's address.
declare module '*?url' {
  const url: string;
  export default url;
}

// Vite injects imported style sheets into the page.
declare module '*.css';
