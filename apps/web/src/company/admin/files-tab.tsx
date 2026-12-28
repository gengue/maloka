import { FileTextIcon, FolderIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { api, type CompanyFile } from "../shared/api";
import { address } from "../shared/format";
import {
  Empty,
  failed,
  FEW,
  List,
  Note,
  PickFiles,
  Row,
  Search,
  Tile,
  useApi,
  useSome,
} from "../shared/parts";

export function FilesTab() {
  const [files, reloadFiles] = useApi<CompanyFile[]>("files");
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const [some, more] = useSome(
    (files ?? []).filter((file) => file.path.toLowerCase().includes(words)),
    words,
  );
  if (!files) return null;
  const upload = async (list: File[]) => {
    try {
      for (const file of list) {
        const name = file.webkitRelativePath.split("/").slice(1).join("/") || file.name;
        if (name.split("/").some((part) => part.startsWith("."))) continue;
        await api(`files/${address(name)}`, "PUT", new Blob([file]));
      }
    } catch (error) {
      failed(error);
    }
    await reloadFiles();
  };
  const add = (
    <>
      <PickFiles label="Add files" onPick={(list) => void upload(list)} />
      <PickFiles folder label="Add a folder" onPick={(list) => void upload(list)} />
    </>
  );
  return (
    <>
      {files.length === 0 ? (
        <Empty icon={FolderIcon} title="Nothing here yet" actions={add}>
          Add what people keep asking for, such as a price list or the holiday policy.
        </Empty>
      ) : null}
      {files.length > FEW ? <Search label="Search files" value={text} onChange={setText} /> : null}
      {files.length > 0 && some.length === 0 ? <Note>Nothing found.</Note> : null}
      {some.length > 0 ? (
        <List>
          {some.map((file) => (
            <Row key={file.path}>
              <Tile icon={FileTextIcon} name={file.path} hue={200} />
              <a
                className="min-w-0 flex-1 truncate hover:underline"
                href={`/company/files/${address(file.path)}`}
              >
                {file.path}
              </a>
              <span className="text-muted-foreground text-xs tabular-nums">
                {new Intl.NumberFormat(navigator.language, {
                  style: "unit",
                  unit: "kilobyte",
                  maximumFractionDigits: 0,
                }).format(Math.ceil(file.size / 1000))}
              </span>
              <Button
                size="sm"
                variant="ghost-destructive"
                aria-label={`Remove: ${file.path}`}
                onClick={() =>
                  void api(`files/${address(file.path)}`, "DELETE").then(reloadFiles, failed)
                }
              >
                Remove
              </Button>
            </Row>
          ))}
        </List>
      ) : null}
      {more}
      {files.length > 0 ? <div className="flex gap-2">{add}</div> : null}
    </>
  );
}
