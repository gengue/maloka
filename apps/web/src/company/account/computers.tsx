import { Button } from "../../components/ui/button";
import { api } from "../shared/api";
import { when } from "../shared/format";
import { failed, List, Row, Section, useApi } from "../shared/parts";

type Computer = { id: number; name: string; createdAt: string; usedAt: string | null };

/** The computers where someone is signed in to the app: one's own, or for an administrator another person's. */
export function Computers({ of }: { of?: number }) {
  const path = of === undefined ? "computers" : `admin/people/${of}/computers`;
  const [computers, reload] = useApi<Computer[]>(path);
  if (!computers?.length) return null;
  return (
    <Section title="Computers">
      <List>
        {computers.map(({ id, name, createdAt, usedAt }) => (
          <Row key={id}>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{name}</p>
              <p className="truncate text-muted-foreground text-xs">
                {usedAt ? `Last used: ${when(usedAt)}` : `Signed in: ${when(createdAt)}`}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost-destructive"
              onClick={() =>
                confirm("Sign out this computer? The assistant stops working there.") &&
                void api(`${path}/${id}`, "DELETE").then(reload, failed)
              }
            >
              Sign out
            </Button>
          </Row>
        ))}
      </List>
    </Section>
  );
}
