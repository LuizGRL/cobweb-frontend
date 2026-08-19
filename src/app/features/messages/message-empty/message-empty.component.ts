import { Component } from '@angular/core';

@Component({
  selector: 'app-message-empty',
  standalone: true,
  host: { class: 'flex flex-1 items-center justify-center text-slate-500' },
  template: `<p>Selecione um canal de texto.</p>`,
})
export class MessageEmptyComponent {}
