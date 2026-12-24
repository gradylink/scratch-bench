#include "render.h"

#include <stdio.h>
#include <stdlib.h>

// sb3c adapter that prints the list output to the console.

static const SbList *find_output(void) {
  for (size_t i = 0; i < sb_rt.targets.len; i++) {
    const SbTarget *target = sb_rt.targets.items[i];
    if (!target->sprite->is_stage) {
      continue;
    }
    for (int32_t j = 0; j < target->sprite->list_count; j++) {
      if (sb_str_equals_ascii(target->sprite->lists[j].name, "output")) {
        return &target->lists[j];
      }
    }
  }
  return NULL;
}

static void print_new_items(const SbList *output) {
  static size_t printed;
  if (printed > output->len) {
    printed = output->len;
  }
  if (printed == output->len) {
    return;
  }
  while (printed < output->len) {
    char *text = sb_str_to_utf8(sb_to_str(output->items[printed++]), NULL);
    printf("[PROJECT] %s\n", text);
    free(text);
  }
  fflush(stdout);
}

int main(int argc, char **argv) {
  volatile char stack_marker = 0;
  sb_stack_bottom = (void *)&stack_marker;
  sb_rt.headless = argc > 1 && strcmp(argv[1], "--headless") == 0;
  sb_rt.exit_when_done = true;
  sb_rt.turbo = sb_project.turbo;

  sb_render.scale = 1;

  sb_loop_begin();
  const SbList *output = find_output();
  if (!output) {
    fprintf(stderr, "project has no list named \"output\"\n");
    return 1;
  }
  while (sb_loop_frame()) {
    print_new_items(output);
    sb_sleep_ms(sb_loop_rest());
  }
  print_new_items(output);
  return 0;
}
