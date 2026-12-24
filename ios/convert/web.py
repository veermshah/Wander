"""Writes the web app's version of the network that names things.

    uv run python web.py            writes ../../public/models/wander-things-f16.onnx

The same D-FINE medium as the iPhone app. Its weights are stored in half precision, which halves the
download, and the browser widens them again as it loads, because the network's box math needs full precision.
Browsers without WebGPU keep the smaller wander-objects-q8.onnx, which a processor can manage.
"""

import warnings
from pathlib import Path

import torch
import torch.nn as nn
from torch.nn.utils import parametrize
from torch.onnx._internal import onnx_proto_utils
from transformers import DFineForObjectDetection
from transformers.models.d_fine import modeling_d_fine as dfine

BUILDER = Path(__file__).parent.parent.parent / "builder"
OUT = BUILDER.parent / "public" / "models" / "wander-things-f16.onnx"


# Browsers can't compute in double precision, which this table of positions is made with. The picture is always 640 x 640, so make it now.
_table = dfine.build_2d_sinusoidal_position_embedding(20, 20, 256, 10000, device=torch.device("cpu")).float().unsqueeze(0)
dfine.DFineSinePositionEmbedding.forward = lambda self, width, height, device, dtype: _table


def inverse_sigmoid(x, eps=1e-5):
    """The same sum as the original, whose limits also come out in double precision."""
    low = torch.tensor([eps], dtype=torch.float32)
    x = torch.minimum(torch.maximum(x, low * 0), low * 0 + 1)
    return torch.log(torch.maximum(x, low) / torch.maximum(1 - x, low))


dfine.inverse_sigmoid = inverse_sigmoid


class Widen(nn.Module):
    """Kept in half precision, used in full."""

    def forward(self, x):
        return x.float()

    def right_inverse(self, x):
        return (x.half(),)  # as a tuple, because only then may the type change


class Named(nn.Module):
    """Takes a 640 x 640 picture from 0 to 1. Gives the best kind for each of 300 boxes, so the browser needn't search 366 kinds for it."""

    def __init__(self):
        super().__init__()
        self.net = DFineForObjectDetection.from_pretrained(BUILDER / ".models" / "dfine-m-365", local_files_only=True, anchor_image_size=[640, 640], attn_implementation="eager").eval()
        for part in list(self.net.modules()):
            for name, value in [*part.named_parameters(recurse=False), *part.named_buffers(recurse=False)]:
                if value.dtype == torch.float32 and value.numel() > 64:
                    parametrize.register_parametrization(part, name, Widen(), unsafe=True)

    def forward(self, image):
        r = self.net(pixel_values=image, return_dict=True)
        score, kind = r.logits.sigmoid().max(-1)
        return score, kind.to(torch.int32), r.pred_boxes


if __name__ == "__main__":
    warnings.filterwarnings("ignore")
    # The last step of an export adds custom functions, which needs one more package. This network has none to add.
    onnx_proto_utils._add_onnxscript_fn = lambda model, _: model
    with torch.no_grad():
        torch.onnx.export(Named().eval(), (torch.rand(1, 3, 640, 640),), str(OUT), input_names=["image"], output_names=["score", "kind", "box"], opset_version=17, dynamo=False, do_constant_folding=False)
    print(OUT.name, OUT.stat().st_size)
