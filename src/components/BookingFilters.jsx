import { Badge, Button, CloseButton, Collapsible, Field, Flex, Input, InputGroup, NativeSelect } from "@chakra-ui/react";
import { CalendarArrowDown, CalendarArrowUp, CalendarSync, Filter, Search } from "lucide-react";
import { useState } from "react";
import { NO_FILTER } from "../booking/filter";

/** How many of the panel's criteria are set (text search is visible on its own, so it isn't counted). */
function activeCount(filter) {
  return ['status', 'booker', 'from', 'to'].filter((key) => filter[key]).length;
}

export default function BookingFilters({ sortOrder, setSortOrder, handleRefetch, refreshDisabled, filter, setFilter, bookers }) {
  const [open, setOpen] = useState(false);
  const count = activeCount(filter);

  const toggleSortOrder = () => {
    setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
  };

  const set = (key) => (e) => setFilter({ ...filter, [key]: e.target.value });

  return (
    <Flex direction={'column'} gap={2} mb={2} flexShrink={0} maxW={'100%'}>
      <InputGroup
        startElement={<Search size={16} />}
        endElement={filter.text ? (
          <CloseButton size="xs" aria-label="Effacer la recherche" onClick={() => setFilter({ ...filter, text: '' })} />
        ) : undefined}
      >
        <Input
          size="sm"
          placeholder="Rechercher un titre ou une personne"
          value={filter.text}
          onChange={set('text')}
        />
      </InputGroup>

      <Collapsible.Root open={open} onOpenChange={(e) => setOpen(e.open)}>
        <Flex direction={'row'} gap={2} flexWrap={'wrap'}>
          <Button size="sm" onClick={toggleSortOrder} variant="outline" colorPalette="brand" flexShrink={0}>
            {sortOrder === 'asc' ? <CalendarArrowDown /> : <CalendarArrowUp />}
            Date
          </Button>
          <Collapsible.Trigger asChild>
            <Button size="sm" variant={open ? 'subtle' : 'outline'} flexShrink={0}>
              <Filter /> Filtres
              {count > 0 && <Badge size="sm" colorPalette="brand" variant="solid">{count}</Badge>}
            </Button>
          </Collapsible.Trigger>
          <Button size="sm" onClick={handleRefetch} disabled={refreshDisabled} variant="outline" flexShrink={0}>
            <CalendarSync /> Rafraichir
          </Button>
        </Flex>

        <Collapsible.Content>
          <Flex direction={'column'} gap={2} pt={2}>
            <Flex gap={2} direction={'row'}>
              <Field.Root flex={1}>
                <Field.Label fontSize="xs">Statut</Field.Label>
                <NativeSelect.Root size="sm">
                  <NativeSelect.Field value={filter.status} onChange={set('status')}>
                    <option value="">Tous</option>
                    <option value="CONFIRMED">Confirmée</option>
                    <option value="PENDING">Provisoire</option>
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
              </Field.Root>
              <Field.Root flex={1}>
                <Field.Label fontSize="xs">Réservée par</Field.Label>
                <NativeSelect.Root size="sm">
                  <NativeSelect.Field value={filter.booker} onChange={set('booker')}>
                    <option value="">Tout le monde</option>
                    {bookers.map((booker) => (
                      <option key={booker.id} value={booker.id}>{booker.name}</option>
                    ))}
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
              </Field.Root>
            </Flex>
            <Flex gap={2} direction={'row'}>
              <Field.Root flex={1}>
                <Field.Label fontSize="xs">Du</Field.Label>
                <Input size="sm" type="date" value={filter.from} max={filter.to || undefined} onChange={set('from')} />
              </Field.Root>
              <Field.Root flex={1}>
                <Field.Label fontSize="xs">Au</Field.Label>
                <Input size="sm" type="date" value={filter.to} min={filter.from || undefined} onChange={set('to')} />
              </Field.Root>
            </Flex>
            {count > 0 && (
              <Button size="xs" variant="ghost" alignSelf={'flex-end'} onClick={() => setFilter({ ...NO_FILTER, text: filter.text })}>
                Effacer les filtres
              </Button>
            )}
          </Flex>
        </Collapsible.Content>
      </Collapsible.Root>
    </Flex>
  )
}
