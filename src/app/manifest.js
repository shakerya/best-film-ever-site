export default function manifest() {
  return {
    name: "Best Film Ever",
    short_name: "Best Film Ever",
    description:
      "Browse Best Film Ever podcast episodes, vote in the Beetroot Metric poll, submit Patron Fifth-Seats, and play GIF of the Week.",
    start_url: "/",
    display: "standalone",
    background_color: "#09090b",
    theme_color: "#09090b",
    icons: [
      {
        src: "/bfe-logo-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/bfe-logo.png",
        sizes: "192x192",
        type: "image/png",
      },
    ],
  };
}
