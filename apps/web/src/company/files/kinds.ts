import {
  FileArchiveIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FilmIcon,
  GlobeIcon,
  ImageIcon,
  type LucideIcon,
  MusicIcon,
  PresentationIcon,
} from "lucide-react";

type Look = [icon: LucideIcon, hue: number, name: string];
const LOOKS: [RegExp, Look][] = [
  [/\.pdf$/i, [FileTextIcon, 25, "PDF"]],
  [/\.(docx?|odt|rtf|md|txt)$/i, [FileTextIcon, 255, "Document"]],
  [/\.(xlsx?|csv|tsv|ods)$/i, [FileSpreadsheetIcon, 150, "Table"]],
  [/\.(pptx?|odp|key)$/i, [PresentationIcon, 52, "Slides"]],
  [/\.(png|jpe?g|gif|webp|svg|avif|heic)$/i, [ImageIcon, 320, "Image"]],
  [/\.(mp4|mov|webm)$/i, [FilmIcon, 285, "Video"]],
  [/\.(mp3|wav|m4a|ogg)$/i, [MusicIcon, 200, "Audio"]],
  [/\.html?$/i, [GlobeIcon, 180, "Web page"]],
  [/\.(zip|tar|gz|7z)$/i, [FileArchiveIcon, 90, "Archive"]],
];

/** How a file looks, by what its name says it is. */
export const kindOf = (path: string): Look =>
  LOOKS.find(([ending]) => ending.test(path))?.[1] ?? [FileIcon, 232, "File"];
