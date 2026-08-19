import { Component } from '@angular/core';

@Component({
  selector: 'app-guild-empty',
  standalone: true,
  host: { class: 'flex flex-1 items-center justify-center text-slate-500' },
  template: `<p>Selecione uma guild ou crie uma nova.</p>`,
})
export class GuildEmptyComponent {}
