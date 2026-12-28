import "../cinematic.css";
import "./encheres.css";

import EncheresClient from "./EncheresClient";

export const metadata = {
  title: "Enchères chaudes",
  description: "Enchères eBay de cartes de hockey qui finissent dans moins de 24 h pour les joueurs les plus suivis.",
  openGraph: {
    title: "Enchères chaudes — Card Metrics",
    description: "Les enchères eBay de cartes de hockey qui finissent bientôt, celles sous le prix demandé ailleurs en premier.",
  },
};

export default function EncheresPage() {
  return <EncheresClient />;
}
