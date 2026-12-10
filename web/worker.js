// Runs in front of the static site. Its only job is to send www to the root
// domain so the site has one address; everything else is served from assets.
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === 'www.gruntkit.com') {
      url.hostname = 'gruntkit.com';
      return Response.redirect(url.toString(), 301);
    }
    return env.ASSETS.fetch(request);
  },
};
