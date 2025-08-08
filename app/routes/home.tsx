import Welcome from "../welcome/welcome";

export function meta() {
  return [
    { title: "New React Router App" },
    { name: "description", content: "Welcome to Henry's React Router!" },
  ];
}

export default function Home() {
  return <Welcome />;
}
